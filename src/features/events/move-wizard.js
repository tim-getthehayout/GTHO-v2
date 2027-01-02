import { poolWritesEnabled, liveFeedPools, writePoolCheck, writePoolTransfer, poolExecutionKey, afterObservation, previewPoolCheck, poolInput } from '../feed/pool-ledger.js';
import { renderPlausibilityWarnings, clearPlausibilityWarnings } from '../feed/plausibility-warning.js';
import { poolConversion, poolDisplayMode, poolHistory } from '../../calcs/feed-pools.js';
import { residualAlreadyLines } from '../feed/residual-hint.js';
import { rowInstant } from '../../utils/date-utils.js';
import { windowBoundaryIso } from '../../calcs/primitives/observation-timestamp.js';
import { reviewSave, inputField, stateField, observationField } from '../assistant/entry-review.js';
import { bindEntryFields } from '../assistant/entry-fields.js';
import { MOVE_ENTRY_FIELDS } from './move-wizard-entry-fields.js';
/** @file Move wizard — CP-19. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet, ensureSheetDOM } from '../../ui/sheet.js';
import { getAll, getById, add, update, closePaddockWindow, runDurableWrite, beginBatch, endBatch } from '../../data/store.js';
import { getLiveWindowHeadCount, getLiveWindowAvgWeight } from '../../calcs/window-helpers.js';
import { logger } from '../../utils/logger.js';
import { maybeShowEmptyGroupPrompt } from '../animals/empty-group-prompt.js';
import { getUnitSystem } from '../../utils/preferences.js';

import * as EventEntity from '../../entities/event.js';
import { createObservation } from './index.js';
import * as FeedEntryEntity from '../../entities/event-feed-entry.js';
import * as FeedCheckEntity from '../../entities/event-feed-check.js';
import * as FeedCheckItemEntity from '../../entities/event-feed-check-item.js';
import { renderPreGrazeCard } from '../observations/pre-graze-card.js';
import {
  isNoPasturePw, renderStoredFeedOnlyCheckbox, renderConfinementReasonFields,
  shouldOfferConfinementCapture, confinementCaptureVisible,
} from './no-pasture.js';
import { isConfinementLocation } from './confinement-forage-ui.js';
import { renderPostGrazeCard } from '../observations/post-graze-card.js';
import { getLiveRemainingForMove } from '../../calcs/feed-state.js';
import { showToast } from '../../ui/toast.js';
import {
  renderStep1, renderStep2, createDestinationEvent, joinExistingEvent,
  destinationLocationIds, summedPaddockAcres, feedDestinationId,
} from './wizard-shared.js';
import { checkWindowCloses } from './window-close-guard.js';
import { openDateConflictDialog } from './date-conflict-dialog.js';
import { openJoinedAfterCloseDialog } from './joined-after-close-dialog.js';
import {
  classifyEventGroupWindowsForClose,
  classifyPaddockWindowsForClose,
  applyGroupWindowClosePlan,
  arrivalEarlierThanDeparture,
  findGroupDayOverlaps,
  overlapWarningText,
  eventDisplayName,
  renderOverlapWarning,
} from './window-integrity.js';
import { getLocalTodayStr, formatDate } from '../../utils/date-utils.js';
import { findPriorWindowsToEnd, renderPriorWindowOffers, acceptedOfferGroupIds, applyPriorWindowEnds } from './prior-window-offer.js';
import {
  deriveMoveWizardMode, selfOwnedMoveLocationIds, moveDestinationPreflightError,
} from './open-cohort.js';
import { groupAmountText, unitLabelForMode, poolInputCanonicalValue, poolInputDisplayValue, poolAmountText } from '../feed/pool-display.js';
import { feedUnitLabel } from '../../utils/feed-units.js';

// ---------------------------------------------------------------------------
// Move Wizard (CP-19)
// ---------------------------------------------------------------------------

let moveWizardSheet = null;

const SHEET_SHELL = {
  wrapId: 'move-wizard-sheet-wrap',
  panelId: 'move-wizard-sheet-panel',
  zIndex: '210',
  onBackdropClick: () => moveWizardSheet?.close(),
};

export function openMoveWizard(sourceEvent, operationId, farmId, opts = {}) {
  ensureSheetDOM(SHEET_SHELL);
  if (!moveWizardSheet) {
    moveWizardSheet = new Sheet('move-wizard-sheet-wrap');
  }

  const panel = document.getElementById('move-wizard-sheet-panel');
  if (!panel) return;
  clear(panel);

  const unitSys = getUnitSystem();

  // OI-0066: scoped variant — the wizard moves one group off the source event
  // instead of the whole event. The source event stays open as long as any
  // other open group window remains; it only closes when the last group leaves.
  // Scoped mode also skips feed transfer (feed stays with the source event's
  // remaining groups).
  const scopedGroupWindowId = opts.scopedGroupWindowId || null;

  // Wizard state
  const state = {
    executionKey: poolExecutionKey(operationId, 'move-pool-event'),
    step: 1,
    destType: null,        // 'new' | 'join'
    locationId: null,
    locationIds: [],
    feedLocationId: null,
    existingEventId: null,
    destFarmId: farmId,    // Farm chip selection (default = source farm)
    stripGraze: false,
    noPasture: false,
    stripSizePct: 100,
    stripCount: 1,
    // Close-out
    dateOut: farmClockNow(operationId).date,
    timeOut: farmClockNow(operationId).time,
    // New event
    dateIn: farmClockNow(operationId).date,
    timeIn: farmClockNow(operationId).time,
    // OI-0101: one-way mirror — dateOut/timeOut auto-populate dateIn/timeIn
    // until the farmer types into the open-side input once; after that the
    // mirror stops. Editing the open values never rewrites close values.
    dateInTouched: false,
    timeInTouched: false,
    // OI-0066: scoped-move context. When set, close-out limits to this GW;
    // paddock-window + source-event close run only if the last group is leaving.
    scopedGroupWindowId,
    // Group overlap prevention (a): prior-stay offers the farmer unticked (window ids).
    priorDeclined: new Set(),
  };

  const seed = opts.initialFields || {};
  for (const key of ['destType','locationId','locationIds','feedLocationId','existingEventId','destFarmId','stripGraze','stripSizePct','stripCount','noPasture','dateOut','timeOut','dateIn','timeIn']) if (Object.hasOwn(seed,key)) state[key] = seed[key];
  if (opts.review && ['new','join'].includes(state.destType)) state.step = 3;
  function render() {
    clear(panel);

    // Dots
    panel.appendChild(el('div', { className: 'wiz-dots' }, [
      el('span', { className: `wiz-dot${state.step >= 1 ? ' active' : ''}${state.step > 1 ? ' done' : ''}` }),
      el('span', { className: `wiz-dot${state.step >= 2 ? ' active' : ''}${state.step > 2 ? ' done' : ''}` }),
      el('span', { className: `wiz-dot${state.step >= 3 ? ' active' : ''}` }),
    ]));

    if (state.step === 1) renderStep1(panel, state, render, () => moveWizardSheet?.close());
    else if (state.step === 2) renderStep2(panel, state, render, operationId, sourceEvent);
    else renderStep3(panel, state, sourceEvent, operationId, farmId, unitSys, opts,render);
  }

  render();
  moveWizardSheet.open();
}

// Step 3: Close & Move

function farmClockNow(operationId) {
  const zone = getAll('operations').find((row) => row.id === operationId)?.timezone || undefined;
  const now = new Date();
  const date = zone ? formatDate(now, zone) : getLocalTodayStr();
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  let hour = parts.find((part) => part.type === 'hour')?.value || '00';
  if (hour === '24') hour = '00';
  const minute = parts.find((part) => part.type === 'minute')?.value || '00';
  return { date, time: hour + ':' + minute };
}

function feedTransferTime(date, time, operationId) {
  if (time) return time;
  const now = farmClockNow(operationId);
  if (date && date === now.date) return now.time;
  return null;
}

function displayDay(date) {
  if (!date) return '';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'));
}

function displayClock(time) {
  const raw = time || '12:00';
  const [h, m] = raw.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return ((h % 12) || 12) + ':' + String(m).padStart(2, '0') + ' ' + suffix;
}

function settledLineAt(eventId, locationId, feedTypeId, date, time) {
  const through = rowInstant(date, time);
  const input = poolInput(eventId);
  const history = poolHistory(input);
  const key = eventId + '|' + locationId + '|' + feedTypeId;
  const prior = history.records.filter((record) => record.key === key && record.stamp <= through);
  const latest = prior[prior.length - 1];
  if (!latest) return null;
  let check = null;
  let residual = null;
  if (latest.order === 1) check = latest.check;
  else if (latest.residual) {
    residual = latest;
    check = input.checks.find((row) => row.id === latest.row.transferId) || null;
  } else return null;
  if (!check || check.date !== date) return null;
  if (!residual) residual = history.records.find((record) => record.key === key && record.residual && record.row && record.row.transferId === check.id && record.stamp <= through) || null;
  return { check, residualQty: residual ? Number(residual.quantity) : null, residualUnit: residual && residual.row ? residual.row.unitSnapshot : null };
}

function laterFeedCheck(eventId, date, time) {
  const through = rowInstant(date, time);
  const later = getAll('eventFeedChecks')
    .filter((check) => check.eventId === eventId && !check.isCloseReading && rowInstant(check.date, check.time) > through)
    .sort((a, b) => rowInstant(a.date, a.time).localeCompare(rowInstant(b.date, b.time)));
  return later[0] || null;
}


function normalizedMoveTime(time) {
  if (time == null || String(time).trim() === '') return '';
  const [hour = '', minute = '', second = '00'] = String(time).split(':');
  const sec = second.split('.')[0] || '00';
  if (sec === '00' || Number(sec) === 0) return hour.padStart(2, '0') + ':' + minute.padStart(2, '0');
  return hour.padStart(2, '0') + ':' + minute.padStart(2, '0') + ':' + sec.padStart(2, '0');
}

function wizardPoolGroups(eventId,date,time){return Object.fromEntries([...liveFeedPools(eventId,date,time)].map(([,pool])=>{const mode=poolDisplayMode(pool);return [`${pool.feedTypeId}|${pool.locationId}`,{feedTypeId:pool.feedTypeId,locationId:pool.locationId,total:pool.q??NaN,unit:mode.unit,massBased:mode.massBased}];}));}
/** OI-0259: Step 3 remaining input is the close-check qty (no live prefill). */
function readSplitInput(input, massBased) {
  const raw = input ? String(input.value).trim() : '';
  if (raw === '') return { blank: true, value: 0, invalid: false };
  const typed = Number(raw);
  if (!Number.isFinite(typed) || typed < 0) return { blank: false, value: NaN, invalid: true };
  if (!massBased) return { blank: false, value: typed, invalid: false };
  const canonical = poolInputCanonicalValue(input, true);
  if (!Number.isFinite(canonical) || canonical < 0) return { blank: false, value: NaN, invalid: true };
  return { blank: false, value: canonical, invalid: false };
}

function splitAmounts(toggle) {
  const residual = readSplitInput(toggle?.residualInput, !!toggle?.massBased);
  const moved = readSplitInput(toggle?.movedInput, !!toggle?.massBased);
  return {
    residual,
    moved,
    bothBlank: residual.blank && moved.blank,
    invalid: residual.invalid || moved.invalid,
    close: residual.value + moved.value,
    movedQty: moved.value,
  };
}

function enteredRemainingQty(toggle) {
  return splitAmounts(toggle).close;
}

function enteredMovedQty(toggle) {
  return splitAmounts(toggle).movedQty;
}

function displaySplitNumber(canonical, toggle) {
  const shown = poolInputDisplayValue(canonical, !!toggle?.massBased);
  const n = Number(shown);
  if (!Number.isFinite(n)) return String(shown);
  return String(Math.round(n * 1e8) / 1e8);
}

// OI-0289 / #583: locked key and copy in en.json (`event.feedTransferNothingToCarry`).
export const MOVE_NOTHING_TO_CARRY_KEY = 'event.feedTransferNothingToCarry';

/**
 * OI-0289 / #583 — pool-path preflight for a Move-choice leftover.
 * Check order (brief §2.3): missing/unusable conversion or quantity above
 * the live pool → `pool.unavailable`; numeric 0 (`-0` counts as 0) with a
 * usable conversion → residual hint; otherwise the carry may proceed.
 * Negatives never reach this helper: the OI-0259 gate runs first.
 * The legacy non-pool dry-run path is out of scope and unchanged.
 *
 * @returns {string|null} a status message, or null if the carry may proceed
 */
export function poolMoveCarryPreflightMessage({ conversion, qty, availableQty }) {
  if (!conversion || qty > availableQty + 1e-8) return t('pool.unavailable');
  if (qty === 0) return t(MOVE_NOTHING_TO_CARRY_KEY);
  return null;
}

function transferWizardPools(toggles,sourceEvent,destinationEventId,destinationLocationId,operationId,date,time,arrival){
  for(const toggle of toggles||[]){
    const movedQty = enteredMovedQty(toggle);
    if(!(movedQty > 0)) continue;
    const arrived=arrival && rowInstant(arrival.date,arrival.time)!==rowInstant(date,time)?arrival:afterObservation(date,time);
    writePoolTransfer({operationId,eventId:sourceEvent.id,feedTypeId:toggle.feedTypeId,locationId:toggle.locationId,date,time,quantity:movedQty,unit:toggle.unit,destinationEventId,destinationLocationId,arrival:arrived,allowClosed:true});
  }
}



/** OI-0286: dateIn/timeIn are the close instant when a self-owned paddock is picked. */
function tiedOpenTimes(dateOut, timeOut) {
  return { dateIn: dateOut, timeIn: timeOut || null };
}

function shouldTransferWizardFeed(mode, toggles) {
  return mode !== 'scoped-remaining' && !!(toggles && toggles.length);
}

function currentMoveTimes(state, inputs) {
  const dateOut = inputs.dateOut?.value || state.dateOut;
  const timeOut = (inputs.timeOut?.value || state.timeOut) || null;
  const dateIn = inputs.dateIn?.value || state.dateIn || dateOut;
  const timeIn = (inputs.timeIn?.value || state.timeIn) || null;
  const arrivalDate = state.destType === 'new' ? dateIn : dateOut;
  const arrivalTime = state.destType === 'new' ? timeIn : timeOut;
  return { dateOut, timeOut, arrivalDate, arrivalTime };
}

/** Group overlap prevention (a): prior stays of the moving groups that run past the arrival. */
function movePriorWindows(state, inputs, sourceEvent, sourceGWs) {
  const { arrivalDate, arrivalTime } = currentMoveTimes(state, inputs);
  return findPriorWindowsToEnd({
    groupIds: (sourceGWs || []).map((w) => w.groupId),
    startDate: arrivalDate,
    startTime: arrivalTime,
    excludeEventIds: [sourceEvent.id, state.destType === 'join' ? state.existingEventId : null],
  });
}

function updateMoveOverlapWarning(warningEl, state, inputs, sourceEvent, sourceGWs, suppressGroupIds = new Set()) {
  if (!warningEl) return;
  const { dateOut, timeOut, arrivalDate, arrivalTime } = currentMoveTimes(state, inputs);
  if (state.destType === 'new' && arrivalEarlierThanDeparture(arrivalDate, arrivalTime, dateOut, timeOut)) {
    renderOverlapWarning(warningEl, overlapWarningText({
      start: arrivalDate,
      end: dateOut,
      eventLabel: eventDisplayName(sourceEvent.id),
    }));
    return;
  }
  const ignoreWindowIds = (sourceGWs || []).map((w) => w.id);
  const todayStr = getLocalTodayStr();
  const seen = new Set();
  for (const gw of sourceGWs || []) {
    if (seen.has(gw.groupId)) continue;
    seen.add(gw.groupId);
    // A ticked "end that stay" offer replaces this group's two-places warning.
    if (suppressGroupIds.has(gw.groupId)) continue;
    const overlaps = findGroupDayOverlaps(
      { groupId: gw.groupId, dateJoined: arrivalDate, dateLeft: null },
      { ignoreWindowIds, todayStr },
    );
    if (overlaps.length) {
      const first = overlaps[0];
      renderOverlapWarning(warningEl, overlapWarningText({
        start: first.start,
        end: first.end,
        eventLabel: first.eventLabel,
      }));
      return;
    }
  }
  renderOverlapWarning(warningEl, '');
}

/** OI-0363: names of the flagged land windows when the open stay is entirely 100% stored feed. */
function previousStayStoredNames(sourceEventId) {
  const open = getAll('eventPaddockWindows').filter((w) => w.eventId === sourceEventId && !w.dateClosed);
  const land = open.filter((w) => getById('locations', w.locationId)?.type === 'land');
  if (!land.length || land.some((w) => !isNoPasturePw(w))) return '';
  return land.map((w) => getById('locations', w.locationId)?.name).filter(Boolean).join(', ');
}

/** OI-0363: empty when every own value is null, undefined, or ''. */
function observationPayloadEmpty(values) {
  return Object.values(values || {}).every((v) => v == null || v === '');
}

function renderStep3(panel, state, sourceEvent, operationId, farmId, unitSys, opts = {},parentRender) {
  panel.appendChild(el('h2', { className: 'wizard-step-title' }, [t('event.step3Title')]));

  const inputs = {};

  // OI-0161: derive `mode`, source/destination location types, and the
  // group/paddock names once at function entry. Step 3 copy + observation
  // card visibility gate off these. See OPEN_ITEMS.md → OI-0161 for the
  // full gating tables; the short form:
  //   - mode `'scoped-remaining'` (some groups stay): no post-graze obs.
  //   - mode `'scoped-last'` + land: behaviorally a paddock close → obs.
  //   - mode `'scoped-last'` + confinement: no obs (corral has no residual).
  //   - mode `'full-event'` + land: legacy obs path preserved.
  //   - mode `'full-event'` + confinement: no obs.
  const scopedMode = !!state.scopedGroupWindowId;
  const allOpenGWs = getAll('eventGroupWindows').filter(w =>
    w.eventId === sourceEvent.id && !w.dateLeft);
  const mode = deriveMoveWizardMode(state.scopedGroupWindowId, allOpenGWs);

  // Source paddock window — first open PW on the event. Both scoped and
  // full-event paths use the same lookup; the wizard already operates at
  // event level for the full-event close, and a scoped move's source
  // paddock is whichever PW is currently open.
  const sourcePW = getAll('eventPaddockWindows').find(w =>
    w.eventId === sourceEvent.id && !w.dateClosed);
  const sourceLoc = sourcePW ? getById('locations', sourcePW.locationId) : null;
  const sourceLocationType = sourceLoc?.type ?? 'land'; // defensive default
  const sourcePaddockName = sourceLoc?.name ?? 'paddock';

  const sourceGW = scopedMode
    ? allOpenGWs.find(w => w.id === state.scopedGroupWindowId)
    : null;
  const sourceGroup = sourceGW ? getById('groups', sourceGW.groupId) : null;
  const sourceGroupName = sourceGroup?.name ?? 'group';

  // Destination set (only meaningful when destType === 'new').
  const destIds = state.destType === 'new' ? destinationLocationIds(state) : [];
  const destLocs = destIds.map((id) => getById('locations', id)).filter(Boolean);
  const allDestLand = destLocs.length > 0 && destLocs.every((l) => l.type === 'land');
  // OI-0286: destinations open only on this closing event (live state).
  const selfOwnedSet = state.destType === 'new'
    ? selfOwnedMoveLocationIds({ sourceEventId: sourceEvent.id, mode, destFarmId: state.destFarmId })
    : new Set();
  const selfOwnedDestIds = destIds.filter((id) => selfOwnedSet.has(id));
  const selfOwnedDest = selfOwnedDestIds.length > 0;
  if (selfOwnedDest) {
    // R2: hard tie, regardless of touched state.
    const tied = tiedOpenTimes(state.dateOut, state.timeOut);
    state.dateIn = tied.dateIn;
    state.timeIn = tied.timeIn || '';
  }

  // OI-0161: close-section title reflects the mode. The substituted
  // `closePaddockNamed` is distinct from the long-standing literal
  // `event.closePaddock` ("Close paddock", used by the per-paddock
  // close button at `detail.js:503`) — duplicate keys in en.json
  // silently collide, so OI-0161 carries its own key.
  let closeSectionTitle;
  if (mode === 'scoped-remaining') {
    closeSectionTitle = t('event.moveGroupOutOf', { group: sourceGroupName, paddock: sourcePaddockName });
  } else if (mode === 'scoped-last') {
    closeSectionTitle = t('event.closePaddockNamed', { paddock: sourcePaddockName });
  } else {
    closeSectionTitle = t('event.closeSource');
  }

  // Close source section
  const closeSection = el('div', { className: 'close-open-section' }, [
    el('div', {
      className: 'close-open-section-title',
      'data-testid': 'move-wizard-close-section-title',
    }, [closeSectionTitle]),
  ]);

  closeSection.appendChild(el('label', { className: 'form-label' }, [t('event.dateOut')]));
  inputs.dateOut = el('input', {
    type: 'date', className: 'auth-input', value: state.dateOut,
    'data-testid': 'move-wizard-date-out',
  });
  closeSection.appendChild(inputs.dateOut);

  closeSection.appendChild(el('label', { className: 'form-label' }, [t('event.timeOut')]));
  inputs.timeOut = el('input', {
    type: 'time', className: 'auth-input', value: state.timeOut,
    'data-testid': 'move-wizard-time-out',
  });
  closeSection.appendChild(inputs.timeOut);

  // OI-0101 one-way mirror: cascade dateOut→dateIn and timeOut→timeIn until
  // the farmer touches the dest-side input. Listeners attach to dest inputs
  // below in the `destType === 'new'` block once they exist in the DOM.
  const mirrorDateOut = () => {
    state.dateOut = inputs.dateOut.value;
    if (inputs.dateIn) {
      inputs.dateIn.value = inputs.dateOut.value;
      state.dateIn = inputs.dateOut.value;
    }
  };
  const mirrorTimeOut = () => {
    state.timeOut = inputs.timeOut.value;
    if (inputs.timeIn) {
      inputs.timeIn.value = inputs.timeOut.value;
      state.timeIn = inputs.timeOut.value;
    }
  };
  inputs.dateOut.addEventListener('input', mirrorDateOut);
  inputs.dateOut.addEventListener('change', mirrorDateOut);
  inputs.timeOut.addEventListener('input', mirrorTimeOut);
  inputs.timeOut.addEventListener('change', mirrorTimeOut);

  // Post-graze observation card on close-out section (OI-0112 surface #2).
  // OI-0161: gated on mode + sourceLocationType. Render only when the
  // paddock is actually being vacated (mode === 'scoped-last' or
  // 'full-event') AND the source is a pasture (residual height + recovery
  // window are pasture concepts; confinement / dry-lot has neither).
  // When not rendered: `postGraze` stays null and the executeMoveWizard
  // `if (postGraze)` guards (lines 574, 724) skip validation + getValues.
  const farmSettings = getAll('farmSettings')[0] || null;
  let postGraze = null;
  // OI-0256 Sk1: skip close residual when source window is no_pasture.
  const sourceSkipsResidual = sourceLocationType !== 'land' || isNoPasturePw(sourcePW);
  if ((mode === 'full-event' || mode === 'scoped-last') && !sourceSkipsResidual) {
    postGraze = renderPostGrazeCard({ farmSettings,initialValues: state.postGrazeDraft || opts.initialFields?.postGraze || {} });
    postGraze.container.setAttribute('data-testid', 'move-wizard-post-graze-card');
    closeSection.appendChild(postGraze.container);
  }

  const overlapWarningEl = el('div', {
    className: 'form-hint',
    'data-testid': 'move-wizard-overlap-warning',
    hidden: 'true',
    style: { color: 'var(--amber-d)', marginTop: 'var(--space-3)', marginBottom: 'var(--space-2)' },
  });

  panel.appendChild(closeSection);

  // Open destination section (only for new location)
  let preGraze = null;
  if (state.destType === 'new') {
    const openSection = el('div', { className: 'close-open-section' }, [
      el('div', { className: 'close-open-section-title' }, [t('event.openDest')]),
    ]);

    openSection.appendChild(el('label', { className: 'form-label' }, [t('event.dateIn')]));
    inputs.dateIn = el('input', {
      type: 'date', className: 'auth-input', value: state.dateIn,
      'data-testid': 'move-wizard-date-in',
      ...(selfOwnedDest ? { readonly: 'true' } : {}),
    });
    // OI-0101: first keystroke flips the mirror-stop flag.
    const linkDateIn = () => {
      if (selfOwnedDest) return;
      state.dateIn = inputs.dateIn.value;
      state.dateOut = inputs.dateIn.value;
      inputs.dateOut.value = inputs.dateIn.value;
      rebuildFeed();
    };
    inputs.dateIn.addEventListener('input', linkDateIn);
    inputs.dateIn.addEventListener('change', linkDateIn);
    openSection.appendChild(inputs.dateIn);

    openSection.appendChild(el('label', { className: 'form-label' }, [t('event.timeIn')]));
    inputs.timeIn = el('input', {
      type: 'time', className: 'auth-input', value: state.timeIn,
      'data-testid': 'move-wizard-time-in',
      ...(selfOwnedDest ? { readonly: 'true' } : {}),
    });
    const linkTimeIn = () => {
      if (selfOwnedDest) return;
      state.timeIn = inputs.timeIn.value;
      state.timeOut = inputs.timeIn.value;
      inputs.timeOut.value = inputs.timeIn.value;
      rebuildFeed();
    };
    inputs.timeIn.addEventListener('input', linkTimeIn);
    inputs.timeIn.addEventListener('change', linkTimeIn);
    openSection.appendChild(inputs.timeIn);
    if (selfOwnedDest) {
      openSection.appendChild(el('div', {
        className: 'form-hint',
        'data-testid': 'move-wizard-open-time-locked-hint',
      }, [t('event.moveSelfOwned.openTimeLocked')]));
    }

    // Pre-graze observation card on destination section (OI-0112 surface #1).
    // OI-0124 Phase 1: use OI-0075 fallback — Location entity field is areaHectares.
    // OI-0161: gated on destLocationType. Pre-graze height has no meaning
    // at a confinement / dry-lot, so skip the card entirely on that
    // destination type. Existing-event ('join') path is already gated by
    // the enclosing `state.destType === 'new'` block above.
    if (allDestLand) {
      const storedFeedOnly = renderStoredFeedOnlyCheckbox({
        checked: !!state.noPasture,
        testId: 'move-wizard-no-pasture',
        onChange: (v) => { state.noPasture = v; parentRender(); },
      });
      openSection.appendChild(storedFeedOnly.container);
      // OI-0286 R3: no inheritance, no auto-tick. Remind when the closing
      // window on a self-owned paddock was flagged 100% stored feed.
      if (!state.noPasture) {
        for (const id of selfOwnedDestIds) {
          const oldPw = getAll('eventPaddockWindows').find((w) => w.eventId === sourceEvent.id && w.locationId === id && !w.dateClosed);
          if (!isNoPasturePw(oldPw)) continue;
          openSection.appendChild(el('div', {
            className: 'form-hint',
            'data-testid': `move-wizard-no-pasture-old-flag-hint-${id}`,
          }, [t('event.moveSelfOwned.flagHint', { name: getById('locations', id)?.name || '?' })]));
        }
        // OI-0363: one previous-stay hint per Step 3, unless a self-owned hint is already showing.
        const oldHintShown = selfOwnedDestIds.some((id) => {
          const oldPw = getAll('eventPaddockWindows').find((w) => w.eventId === sourceEvent.id && w.locationId === id && !w.dateClosed);
          return isNoPasturePw(oldPw);
        });
        if (!oldHintShown) {
          const names = previousStayStoredNames(sourceEvent.id);
          if (names) {
            openSection.appendChild(el('div', {
              className: 'form-hint',
              'data-testid': 'move-wizard-prev-stay-flag-hint',
            }, [t('event.movePrevStay.flagHint', { names })]));
          }
        }
      }
      // OI-0256 Sk1: skip dest pre-graze when no_pasture.
      if (!state.noPasture) {
        openSection.appendChild(el('div', {
          className: 'form-hint',
          'data-testid': 'move-wizard-dest-pregraze-hint',
          style: { marginTop: 'var(--space-2)', marginBottom: 'var(--space-2)' },
        }, [t('event.destPreGrazeHint')]));
        preGraze = renderPreGrazeCard({
          farmSettings,
          paddockAcres: summedPaddockAcres(destIds),
          initialValues: state.preGrazeDraft || opts.initialFields?.preGraze || {},
          titleKey: 'event.destPreGrazeTitle',
        });
        preGraze.container.setAttribute('data-testid', 'move-wizard-pre-graze-card');
        openSection.appendChild(preGraze.container);
      }
    }
    if (shouldOfferConfinementCapture(operationId, null)) {
      const fields = renderConfinementReasonFields({
        reason: state.confinementReason,
        note: state.confinementNote,
        visible: confinementCaptureVisible(!!state.noPasture, destIds, null),
        testIdPrefix: 'move-wizard',
      });
      const remember = () => {
        const read = fields.read();
        state.confinementReason = read.confinementReason;
        state.confinementNote = read.confinementNote;
      };
      fields.reasonSelect.addEventListener('change', remember);
      fields.noteInput.addEventListener('input', remember);
      state.confinementFields = fields;
      openSection.appendChild(fields.container);
    } else {
      state.confinementFields = null;
    }

    panel.appendChild(openSection);
  }

  const priorOfferEl = el('div', { 'data-testid': 'move-wizard-prior-offers', hidden: 'true', style: { marginTop: 'var(--space-3)' } });
  panel.appendChild(priorOfferEl);
  panel.appendChild(overlapWarningEl);
  const sourceGWsForWarning = state.scopedGroupWindowId
    ? allOpenGWs.filter((w) => w.id === state.scopedGroupWindowId)
    : allOpenGWs;
  const refreshOverlapWarning = () => {
    const priors = movePriorWindows(state, inputs, sourceEvent, sourceGWsForWarning);
    renderPriorWindowOffers(priorOfferEl, priors, state.priorDeclined, refreshOverlapWarning, 'move-wizard-prior-offer');
    updateMoveOverlapWarning(overlapWarningEl, state, inputs, sourceEvent, sourceGWsForWarning,
      acceptedOfferGroupIds(priors, state.priorDeclined));
  };
  for (const key of ['dateOut', 'timeOut', 'dateIn', 'timeIn']) {
    inputs[key]?.addEventListener('input', refreshOverlapWarning);
  }
  refreshOverlapWarning();

  // Feed transfer section (CP-29; OI-0104: 2-way radio + residual capture).
  // scoped-remaining: hide the transfer card entirely — feed stays with
  // groups that remain on the open source event. Do not fall through to
  // the "No feed to transfer" / all-zero hints.
  let feedEntries = mode === 'scoped-remaining'
    ? []
    : getAll('eventFeedEntries').filter(e => e.eventId === sourceEvent.id);
  const transferToggles = [];
  let settledCount = 0;
  let feedSection = null;
  const feedHost = el('div', { 'data-testid': 'move-wizard-feed-host' });
  const paintFeedTransfer = () => {
  clear(feedHost);
  transferToggles.length = 0;
  settledCount = 0;
  feedSection = null;
  feedEntries = mode === 'scoped-remaining'
    ? []
    : getAll('eventFeedEntries').filter(e => e.eventId === sourceEvent.id);

  if (feedEntries.length) {
    feedSection = el('div', { className: 'close-open-section', style: { marginTop: 'var(--space-4)' } }, [
      el('div', { className: 'close-open-section-title' }, [t('event.feedTransfer')]),
    ]);
    // OI-0135: group labels read live-remaining (most-recent feed-check item per
    // batch × location, falling back to delivery total). Replaces the prior
    // sum-of-delivery-quantities figure, which ignored consumption recorded
    // after delivery and silently inflated both the residual close-reading
    // stamp and the destination delivery row.
    const liveRemaining = getLiveRemainingForMove(sourceEvent.id);
    const evalTime = feedTransferTime(state.dateOut, state.timeOut, operationId);
    const feedGroups = poolWritesEnabled() ? wizardPoolGroups(sourceEvent.id,state.dateOut,evalTime) : {};
    for (const entry of poolWritesEnabled() ? [] : feedEntries) {
      const key = `${entry.batchId}|${entry.locationId}`;
      if (!feedGroups[key]) {
        feedGroups[key] = {
          batchId: entry.batchId,
          locationId: entry.locationId,
          total: liveRemaining[key] ?? 0,
        };
      }
    }

    const feedDestIds = poolWritesEnabled() && state.destType === 'join' ? getAll('eventPaddockWindows').filter(row=>row.eventId===state.existingEventId && !row.dateClosed).map(row=>row.locationId) : destIds;
    if (poolWritesEnabled() && state.destType === 'join' && feedDestIds.length === 1) state.feedLocationId = feedDestIds[0];
    if ((state.destType === 'new' || poolWritesEnabled()) && feedDestIds.length > 1) {
      // OI-0286 R5: when a self-owned paddock already holds leftover hay, the
      // bale destination defaults to it (the hay is physically still there).
      // Otherwise the first selected paddock, as before. A default we set stays
      // recomputable (`feedLocationAuto`) until the user picks one in the select.
      const hayLocationIds = new Set(Object.values(feedGroups).filter((g) => g.total > 0).map((g) => g.locationId));
      const wantedFeedDest = feedDestIds.find((id) => selfOwnedSet.has(id) && hayLocationIds.has(id)) || feedDestIds[0];
      if (!state.feedLocationId || !feedDestIds.includes(state.feedLocationId) || state.feedLocationAuto) {
        state.feedLocationId = wantedFeedDest;
        state.feedLocationAuto = true;
      }
      const feedDest = el('select', {
        className: 'auth-select',
        'data-testid': 'move-wizard-feed-destination',
      }, feedDestIds.map((id) => el('option', {
        value: id,
        ...(id === state.feedLocationId ? { selected: 'true' } : {}),
      }, [getById('locations', id)?.name || t('event.anotherPaddock')])));
      feedDest.addEventListener('change', () => { state.feedLocationId = feedDest.value; state.feedLocationAuto = false; });
      feedSection.appendChild(el('label', { className: 'form-label' }, [t('event.feedDestination')]));
      feedSection.appendChild(feedDest);
    }

    for (const [key, group] of Object.entries(feedGroups)) {
      // OI-0162-A: skip (batch, location) pairs with 0 live remaining.
      // Pre-OI-0162 the wizard rendered a Move/Residual radio for every
      // delivered pair regardless of consumption. Default = Move → on
      // Save, Step 8 tried to write a destination FeedEntry with
      // quantity=0, which `event-feed-entry.js:46` rejects with a throw.
      // The throw was caught silently AFTER source-side closes had
      // already committed (Bug B). Skip-on-zero drops the trigger; the
      // independent close-reading walk in `executeMoveWizard` (Steps 1)
      // still stamps `remainingQuantity: 0` for these pairs so OI-0135
      // / OI-0139 invariants are intact.
      if (group.total <= 0) {
        const settled = poolWritesEnabled() ? settledLineAt(sourceEvent.id, group.locationId, group.feedTypeId, state.dateOut, evalTime) : null;
        if (!settled) continue;
        settledCount += 1;
        const safeSettled = key.replace('|', '-');
        const when = displayDay(settled.check.date) + ', ' + displayClock(settled.check.time);
        const residualText = settled.residualQty > 0
          ? t('event.moveFeedSettledResidual', {
            when,
            amount: (String(settled.residualQty) + ' ' + feedUnitLabel(settled.residualUnit || group.unit || '', settled.residualQty)).trim(),
          })
          : t('event.moveFeedSettledNothing', { when });
        feedSection.appendChild(el('div', {
          style: { padding: '8px 0', borderBottom: '1px solid var(--border)' },
          'data-testid': 'move-wizard-transfer-settled-' + safeSettled,
        }, [
          el('div', { style: { fontSize: '13px', fontWeight: '600', marginBottom: '6px' } }, [(getById('feedTypes', group.feedTypeId)?.name || '?') + ' → ' + (getById('locations', group.locationId)?.name || '?')]),
          el('div', { className: 'form-hint' }, [residualText]),
        ]));
        continue;
      }
      const batch = getById('batches', group.batchId);
      const loc = getById('locations', group.locationId);
      const batchName = group.feedTypeId ? getById('feedTypes',group.feedTypeId)?.name || '?' : batch ? batch.name : '?';
      const locName = loc ? loc.name : '?';
      const unit = group.unit || batch?.unit || '';
      const unitWord = unitLabelForMode({ massBased: !!group.massBased, unit: unit || null });
      const amountText = groupAmountText(group, batch?.unit);
      const safeKey = key.replace('|', '-');
      // OI-0259: remaining input is the close feed check for both Move and
      // Residual. No live/Σ prefill — Save reads this value. The wrapper stays
      // visible regardless of radio choice (OI-0136 was Residual-only).
      const residualInput = el('input', {
        type: 'number', className: 'auth-input settings-input',
        value: '', min: '0', step: 'any',
        'data-testid': 'move-wizard-left-residual-' + safeKey,
      });
      const movedInput = el('input', {
        type: 'number', className: 'auth-input settings-input',
        value: '', min: '0', step: 'any',
        'data-testid': 'move-wizard-moved-' + safeKey,
      });
      const eatenLine = el('div', {
        className: 'form-hint',
        'data-testid': 'move-wizard-eaten-' + safeKey,
      });
      const toggle = {
        key,
        batchId: group.batchId,
        feedTypeId: group.feedTypeId,
        unit,
        massBased: !!group.massBased,
        locationId: group.locationId,
        locationName: locName,
        total: group.total,
        residualInput,
        movedInput,
        eatenLine,
      };
      const refreshEaten = () => {
        const split = splitAmounts(toggle);
        if (split.invalid) {
          eatenLine.textContent = '⚠ ' + t('event.feedTransferResidualAmountBlocked');
          return;
        }
        if (!split.bothBlank && split.close > Number(group.total) + 1e-8) {
          eatenLine.textContent = '⚠ ' + t('event.moveFeedSplitOver', {
            sum: displaySplitNumber(split.close, toggle),
            amount: displaySplitNumber(group.total, toggle),
            loc: locName,
          });
          return;
        }
        const eaten = Number(group.total) - (split.bothBlank ? 0 : split.close);
        eatenLine.textContent = t('event.moveFeedEaten', {
          amount: poolAmountText(eaten, { massBased: !!group.massBased, unit: unit || null }),
        });
      };
      toggle.refreshEaten = refreshEaten;
      residualInput.addEventListener('input', refreshEaten);
      movedInput.addEventListener('input', refreshEaten);
      refreshEaten();
      const residualInputWrap = el('div', {
        style: { marginTop: 'var(--space-2)' },
      }, [
        el('div', {
          className: 'form-hint',
          'data-testid': 'move-wizard-remaining-hint-' + safeKey,
        }, [
          t('event.moveFeedInPaddock') + ': ' + amountText,
        ]),
        el('label', { className: 'form-label', style: { fontSize: '12px' } }, [
          t('event.moveFeedLeftAsResidual') + (unitWord ? ' (' + unitWord + ')' : ''),
        ]),
        residualInput,
        el('label', { className: 'form-label', style: { fontSize: '12px' } }, [
          t('event.moveFeedMovedToNew') + (unitWord ? ' (' + unitWord + ')' : ''),
        ]),
        movedInput,
        eatenLine,
        ...residualAlreadyLines(sourceEvent.id, group.locationId, group.feedTypeId),
      ]);
      transferToggles.push(toggle);

      feedSection.appendChild(el('div', {
        style: { padding: '8px 0', borderBottom: '1px solid var(--border)' },
      }, [
        el('div', {
          style: { fontSize: '13px', fontWeight: '600', marginBottom: '6px' },
          'data-testid': `move-wizard-transfer-label-${safeKey}`,
        }, [
          `${batchName} → ${locName}`,
        ]),
        residualInputWrap,
      ]));
    }
  }

  // OI-0104 Step 3 reorder: feed transfer sits under Close section (between
  // post-graze observation card and Open destination section). Append order:
  //   closeSection → feedSection (if any) → openSection (if destType==='new')
  // OI-0162-A: when feedEntries exist but every (batch, location) pair has
  // 0 live remaining, transferToggles ends up empty after the skip-on-zero
  // pass above. Surface an italic hint so the wizard doesn't render an
  // empty feed-transfer block.
  if (feedSection && (transferToggles.length > 0 || settledCount > 0)) {
    const laterTime = feedTransferTime(state.dateOut, state.timeOut, operationId);
    const later = laterFeedCheck(sourceEvent.id, state.dateOut, laterTime);
    if (later) {
      const checkWhen = later.date === state.dateOut ? displayClock(later.time) : displayDay(later.date) + ', ' + displayClock(later.time);
      feedSection.insertBefore(el('div', {
        className: 'form-hint',
        'data-testid': 'move-wizard-later-check-note',
      }, ['ⓘ ' + t('event.moveFeedLaterCheck', { check: checkWhen, move: displayClock(laterTime) })]), feedSection.children[1] || null);
    }
    if (settledCount > 0 && transferToggles.length === 0) {
      feedSection.appendChild(el('div', {
        className: 'form-hint',
        'data-testid': 'move-wizard-all-settled',
      }, [t('event.moveFeedAllSettled')]));
    }
  }
  if (mode === 'scoped-remaining') {
    feedHost.appendChild(el('div', {
      className: 'form-hint',
      style: { fontStyle: 'italic', marginTop: 'var(--space-4)' },
      'data-testid': 'move-wizard-feed-stays',
    }, [t('event.feedStaysWithRemainingGroups')]));
  } else if (feedSection && (transferToggles.length > 0 || settledCount > 0)) {
    feedHost.appendChild(feedSection);
  } else if (feedEntries.length === 0) {
    feedHost.appendChild(el('div', {
      className: 'form-hint',
      style: { fontStyle: 'italic', marginTop: 'var(--space-4)' },
    }, [t('event.feedTransferNone')]));
  } else if (transferToggles.length === 0) {
    feedHost.appendChild(el('div', {
      className: 'form-hint',
      style: { fontStyle: 'italic', marginTop: 'var(--space-4)' },
      'data-testid': 'move-wizard-feed-transfer-all-zero',
    }, [t('event.feedTransferAllZero')]));
  }
  };
  paintFeedTransfer();
  if (state.feedDraft) {
    for (const row of state.feedDraft) {
      const toggle = transferToggles.find((item) => item.key === row.key);
      if (!toggle) continue;
      if (toggle.residualInput) toggle.residualInput.value = row.residual ?? row.value ?? '';
      if (toggle.movedInput) toggle.movedInput.value = row.moved ?? '';
      toggle.refreshEaten?.();
    }
  }
  closeSection.appendChild(feedHost);
  const rebuildFeed = () => {
    state.dateOut = inputs.dateOut.value;
    state.timeOut = inputs.timeOut.value;
    const kept = transferToggles.map((toggle) => ({
      key: toggle.key,
      residual: toggle.residualInput ? toggle.residualInput.value : '',
      moved: toggle.movedInput ? toggle.movedInput.value : '',
    }));
    paintFeedTransfer();
    for (const row of kept) {
      const toggle = transferToggles.find((item) => item.key === row.key);
      if (!toggle) continue;
      if (toggle.residualInput) toggle.residualInput.value = row.residual ?? row.value ?? '';
      if (toggle.movedInput) toggle.movedInput.value = row.moved ?? '';
      toggle.refreshEaten?.();
    }
  };
  inputs.dateOut.addEventListener('input', rebuildFeed);
  inputs.dateOut.addEventListener('change', rebuildFeed);
  inputs.timeOut.addEventListener('input', rebuildFeed);
  inputs.timeOut.addEventListener('change', rebuildFeed);

  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'move-wizard-status' });
  panel.appendChild(statusEl);
  const warningEl = el('div', { 'data-testid': 'pool-plausibility' });
  panel.appendChild(warningEl);

  const saveBtn = el('button', {
      className: 'btn btn-green',
      'data-testid': 'move-wizard-save',
      onClick: () => attemptSave(false),
    }, [t('action.done')]);
  const dismissWarning=()=>{clearPlausibilityWarnings(warningEl);saveBtn.hidden=false;};
  panel.addEventListener('input',dismissWarning);
  panel.addEventListener('change',dismissWarning);
  const attemptSave=(force=false)=>{
    clear(statusEl);
    const dateOut=inputs.dateOut.value,timeOut=inputs.timeOut.value||null;
    const feedTime=feedTransferTime(dateOut,timeOut,operationId);
    // Assistant review confirms first; executeMoveWizard applies the same split gates.
    if (!opts.review) for (const toggle of transferToggles || []) {
      const split = splitAmounts(toggle);
      if (split.bothBlank) {
        statusEl.appendChild(el('span', { 'data-testid': 'move-wizard-split-error' }, ['⚠ ' + t('event.moveFeedSplitRequired', { loc: toggle.locationName || '' })]));
        return;
      }
      if (split.invalid) {
        statusEl.appendChild(el('span', { 'data-testid': 'move-wizard-split-error' }, ['⚠ ' + t('event.feedTransferResidualAmountBlocked')]));
        return;
      }
      if (split.close > Number(toggle.total) + 1e-8) {
        statusEl.appendChild(el('span', { 'data-testid': 'move-wizard-split-error' }, ['⚠ ' + t('event.moveFeedSplitOver', {
          sum: displaySplitNumber(split.close, toggle),
          amount: displaySplitNumber(toggle.total, toggle),
          loc: toggle.locationName || '',
        })]));
        return;
      }
    }
    const isScoped=!!state.scopedGroupWindowId;
    const feedEntries=isScoped?[]:getAll('eventFeedEntries').filter(e=>e.eventId===sourceEvent.id);
    if(poolWritesEnabled() && feedEntries.length && !force && dateOut){
      try {
        const groups=wizardPoolGroups(sourceEvent.id,dateOut,feedTime);
        const toggles=new Map((transferToggles||[]).map(row=>[row.key,row]));
        const readings=Object.entries(groups).flatMap(([key,group])=>{const toggle=toggles.get(key);if(!toggle)return [];const split=splitAmounts(toggle);if(split.bothBlank||split.invalid)return [];return [{feedTypeId:group.feedTypeId,locationId:group.locationId,unit:group.unit,remainingQuantity:split.close}];});
        if(readings.length && readings.every(row=>Number.isFinite(row.remainingQuantity) && row.remainingQuantity>=0)){
          const warnings=previewPoolCheck({operationId,eventId:sourceEvent.id,date:dateOut,time:feedTime,readings,isCloseReading:true});
          if(warnings.length){
            renderPlausibilityWarnings(warningEl,warnings,{
              onFix:()=>{
                const first=warnings[0];
                const toggle=(transferToggles||[]).find(row=> `${sourceEvent.id}|${row.locationId}|${row.feedTypeId}`===first.poolKey);
                toggle?.residualInput?.focus();
              },
              onSaveAnyway:()=>attemptSave(true),
            });
            saveBtn.hidden=true;
            return;
          }
        }
      } catch (error) {
        statusEl.appendChild(el('span', {}, [error.message]));
        return;
      }
    }
    if(opts.review) reviewSave(opts.review, () => executeMoveWizard(state, inputs, sourceEvent, operationId, farmId, unitSys, statusEl, transferToggles, postGraze, preGraze, opts.review))();
    else executeMoveWizard(state, inputs, sourceEvent, operationId, farmId, unitSys, statusEl, transferToggles, postGraze, preGraze, opts.review);
  };
  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: 'var(--space-5)' } }, [
    el('button', {
      className: 'btn btn-outline',
      onClick: () => {
        const syncPair = (closeValue, startValue, closeState, startState) => {
          if (startValue == null) return closeValue;
          if (closeValue === startValue) return closeValue;
          if (startValue !== startState && closeValue === closeState) return startValue;
          return closeValue;
        };
        const dateOut = inputs.dateOut.value;
        const timeOut = inputs.timeOut.value;
        const dateIn = inputs.dateIn ? inputs.dateIn.value : null;
        const timeIn = inputs.timeIn ? inputs.timeIn.value : null;
        const keptDate = syncPair(dateOut, dateIn, state.dateOut, state.dateIn);
        const keptTime = syncPair(timeOut, timeIn, state.timeOut, state.timeIn);
        state.dateOut = keptDate;
        state.timeOut = keptTime;
        state.dateIn = keptDate;
        state.timeIn = keptTime;
        state.feedDraft = transferToggles.map((toggle) => ({
          key: toggle.key,
          residual: toggle.residualInput ? toggle.residualInput.value : '',
          moved: toggle.movedInput ? toggle.movedInput.value : '',
        }));
        if (postGraze) state.postGrazeDraft = postGraze.getValues();
        if (preGraze) state.preGrazeDraft = preGraze.getValues();
        if (state.confinementFields) {
          const read = state.confinementFields.read();
          state.confinementReason = read.confinementReason;
          state.confinementNote = read.confinementNote;
        }
        state.step = 2;
        parentRender();
      },
    }, [t('action.back')]),
    saveBtn,
  ]));

  const fields = Object.fromEntries(Object.entries(inputs).map(([key,input]) => [key,inputField(input)]));
  for (const key of ['destType','locationId','locationIds','feedLocationId','existingEventId','destFarmId','stripGraze','stripSizePct','stripCount','noPasture']) fields[key] = stateField(state,key);
  if (postGraze) fields.postGraze = observationField(postGraze);
  if (preGraze) fields.preGraze = observationField(preGraze);
  for (const toggle of transferToggles || []) {
    const key = `feed:${toggle.key}`;
    const toggleKey = toggle.key;
    fields[key] = { get: () => {
      const live = transferToggles.find((item) => item.key === toggleKey) || toggle;
      return { residual: live.residualInput?.value || null, moved: live.movedInput?.value || null };
    }, set: value => {
      // These are normal wizard follow-up controls, not inferred feed quantities.
      // Date/time fields are applied first and rebuild the rows, so write the live toggle.
      const live = transferToggles.find((item) => item.key === toggleKey) || toggle;
      if (live.residualInput) live.residualInput.value = value?.residual ?? '';
      if (live.movedInput) live.movedInput.value = value?.moved ?? '';
      live.refreshEaten?.();
    } };
  }
  opts.review?.bind({ ui: 'Move wizard',close: () => moveWizardSheet.close(),entityType: 'events',status: statusEl,fields: bindEntryFields(MOVE_ENTRY_FIELDS, fields),savedRecordId: () => state.destType === 'join' ? state.existingEventId : null });

}

function executeMoveWizard(state, inputs, sourceEvent, operationId, farmId, _unitSys, statusEl, transferToggles, postGraze, preGraze, review = null, acceptZeroLength = false) {
  clear(statusEl);
  statusEl.className = 'auth-error';

  const dateOut = inputs.dateOut.value;
  const timeOut = inputs.timeOut.value || null;
  const feedTime = feedTransferTime(dateOut, timeOut, operationId);

  // Validate observation fields (OI-0040/OI-0041)
  if (postGraze) {
    const pv = postGraze.validate();
    if (!pv.valid) { statusEl.appendChild(el('span', {}, [pv.errors.join(', ')])); return; }
  }
  if (preGraze) {
    const pv = preGraze.validate();
    if (!pv.valid) { statusEl.appendChild(el('span', {}, [pv.errors.join(', ')])); return; }
  }

  if (!dateOut) {
    statusEl.appendChild(el('span', {}, [t('validation.closeDateRequired')]));
    return;
  }

  if (state.destType === 'new' && inputs.dateIn) {
    const dateIn = inputs.dateIn.value;
    const timeIn = inputs.timeIn ? inputs.timeIn.value : '';
    const shownOut = inputs.timeOut.value || '';
    // Self-owned start fields are read-only and Save ties them to the close instant (OI-0286).
    const ownedNow = selfOwnedMoveLocationIds({
      sourceEventId: sourceEvent.id,
      mode: deriveMoveWizardMode(
        state.scopedGroupWindowId,
        getAll('eventGroupWindows').filter((w) => w.eventId === sourceEvent.id && !w.dateLeft),
      ),
      destFarmId: state.destFarmId,
    });
    const selfOwnedNow = destinationLocationIds(state).some((id) => ownedNow.has(id));
    if (!selfOwnedNow && (dateIn !== dateOut || normalizedMoveTime(timeIn) !== normalizedMoveTime(shownOut))) {
      statusEl.appendChild(el('span', { 'data-testid': 'move-wizard-time-mismatch' }, ['⚠ ' + t('event.moveTimesMustMatch')]));
      return;
    }
  }

  // OI-0286 pre-flight, before the first write (also covers a stale picker and
  // the `opts.review` path). Every new-event destination must be free, or open
  // only on this source event while the whole source event closes. Anything
  // else aborts with zero writes. `assertLocationsFree` stays strict; the
  // close-then-open order below is what frees a self-owned paddock.
  let selfOwnedDest = false;
  if (state.destType === 'new') {
    const destIds = destinationLocationIds(state);
    const preMode = deriveMoveWizardMode(
      state.scopedGroupWindowId,
      getAll('eventGroupWindows').filter((w) => w.eventId === sourceEvent.id && !w.dateLeft),
    );
    const blocked = moveDestinationPreflightError({
      sourceEventId: sourceEvent.id, mode: preMode, destFarmId: state.destFarmId, locationIds: destIds,
    });
    if (blocked) {
      statusEl.appendChild(el('span', {}, [blocked]));
      return;
    }
    const owned = selfOwnedMoveLocationIds({ sourceEventId: sourceEvent.id, mode: preMode, destFarmId: state.destFarmId });
    selfOwnedDest = destIds.some((id) => owned.has(id));
    // R2: an untimed close counts 0 hours on its day and an untimed open is
    // ambiguous, so a self-owned paddock needs the time the cows moved.
    if (selfOwnedDest && !timeOut) {
      statusEl.appendChild(el('span', {}, [t('event.moveSelfOwned.timeRequired')]));
      return;
    }
  }

  // OI-0259: block Save when any leftover stored-feed line's remaining input
  // is blank, non-numeric, or negative. Extends the OI-0136 Residual-only
  // gate to both Move and Residual (parity with OI-0119 sub-move close).
  if (transferToggles && transferToggles.length) {
    for (const toggle of transferToggles) {
      const split = splitAmounts(toggle);
      if (split.bothBlank) {
        statusEl.appendChild(el('span', { 'data-testid': 'move-wizard-split-error' }, ['⚠ ' + t('event.moveFeedSplitRequired', { loc: toggle.locationName || '' })]));
        return;
      }
      if (split.invalid) {
        statusEl.appendChild(el('span', { 'data-testid': 'move-wizard-split-error' }, ['⚠ ' + t('event.feedTransferResidualAmountBlocked')]));
        return;
      }
      if (split.close > Number(toggle.total) + 1e-8) {
        statusEl.appendChild(el('span', { 'data-testid': 'move-wizard-split-error' }, ['⚠ ' + t('event.moveFeedSplitOver', {
          sum: displaySplitNumber(split.close, toggle),
          amount: displaySplitNumber(toggle.total, toggle),
          loc: toggle.locationName || '',
        })]));
        return;
      }
    }
  }

  // OI-0162-B Layer 1 — pre-flight FeedEntry validation.
  // Build the destination delivery records in memory first; if any fail
  // FeedEntryEntity.validate (notably the `quantity > 0` invariant), paint
  // errors and return early without writing anything. After OI-0162-A's
  // skip-on-zero pass, every Move-choice toggle has total > 0 by
  // construction — this pre-flight is a defense against future entity-
  // validator additions and against any state.locationId resolving to
  // null mid-write.
  if (transferToggles && transferToggles.length) {
    const dateInPreview = selfOwnedDest ? dateOut : (inputs.dateIn?.value || dateOut);
    const timeInPreview = selfOwnedDest ? timeOut : (inputs.timeIn?.value || null);
    for (const toggle of transferToggles) {
      if (!(enteredMovedQty(toggle) > 0)) continue;
      if(poolWritesEnabled()){
        const pool=liveFeedPools(sourceEvent.id,dateOut,feedTime).get(`${sourceEvent.id}|${toggle.locationId}|${toggle.feedTypeId}`);
        const qty=enteredMovedQty(toggle);
        const preflight=poolMoveCarryPreflightMessage({conversion:poolConversion(pool),qty,availableQty:pool?.q});
        if(preflight){statusEl.textContent=preflight;return;}
        if(state.destType==='new' && rowInstant(dateInPreview,timeInPreview)<rowInstant(dateOut,timeOut)){statusEl.textContent=t('pool.arrival');return;}
        continue;
      }
      const dryRun = FeedEntryEntity.create({
        operationId,
        eventId: '00000000-0000-0000-0000-000000000000', // placeholder; only shape matters here
        batchId: toggle.batchId,
        locationId: state.locationId || toggle.locationId,
        date: dateInPreview,
        time: timeInPreview,
        quantity: enteredRemainingQty(toggle),
        sourceEventId: sourceEvent.id,
      });
      const v = FeedEntryEntity.validate(dryRun);
      if (!v.valid) {
        statusEl.appendChild(el('span', {}, [v.errors.join(', ')]));
        return;
      }
    }
  }

  // OI-0162-C: idempotency guards — refuse to act on an already-closed
  // source. Pre-OI-0162 a re-run on the same closed event silently wrote
  // a duplicate destination event with no group windows (orphan event;
  // produced 01b1617f in production on 2026-05-06). Hoisted from the
  // mid-function computation at the old line ~761; the duplicate
  // computation below is replaced by reads of these locals.
  const isScoped = !!state.scopedGroupWindowId;
  const allOpenSourceGWs = getAll('eventGroupWindows')
    .filter(w => w.eventId === sourceEvent.id && !w.dateLeft);
  const sourceGWs = isScoped
    ? allOpenSourceGWs.filter(w => w.id === state.scopedGroupWindowId)
    : allOpenSourceGWs;

  if (!isScoped && sourceEvent.dateOut) {
    statusEl.appendChild(el('span', {}, [t('event.moveWizardSourceClosed')]));
    return;
  }
  if (sourceGWs.length === 0) {
    statusEl.appendChild(el('span', {}, [t('event.moveWizardNothingToMove')]));
    return;
  }

  // OI-0185 — pre-flight source-window close dates BEFORE any write fires.
  // The pre-OI-0185 path closed group windows first, then threw on a source
  // paddock window whose date_opened post-dated the move-out (live repro
  // 2026-06-14: E-series source PW opened 06-14, move-out 06-06, four group
  // windows stamped `left 06-06`, no destination created, 46 head orphaned).
  // Source PW pre-flight only applies when the close branch will actually fire
  // — that's the `lastGroupLeaving` predicate the write path uses below.
  const remainingAfterClose = allOpenSourceGWs.filter(w => !sourceGWs.some(closed => closed.id === w.id));
  const willCloseSourcePaddocks = remainingAfterClose.length === 0;
  const windowPlan = classifyEventGroupWindowsForClose(sourceEvent.id, dateOut, timeOut, {
    eventClosing: willCloseSourcePaddocks,
    scopedGroupWindowIds: isScoped ? [state.scopedGroupWindowId] : null,
  });
  if (windowPlan.toReview.length && !acceptZeroLength) {
    openJoinedAfterCloseDialog({
      windows: windowPlan.toReview,
      closeDate: dateOut,
      closeTime: timeOut,
      onConfirm: () => {
        const again = () => executeMoveWizard(state, inputs, sourceEvent, operationId, farmId, _unitSys, statusEl, transferToggles, postGraze, preGraze, review, true);
        if (review) review.requestConfirmation(again);
        else again();
      },
    });
    return;
  }

  const conflicts = checkWindowCloses(sourceEvent.id, dateOut, timeOut, {
    scopedGroupWindowIds: isScoped ? [state.scopedGroupWindowId] : null,
    includePaddockWindows: willCloseSourcePaddocks,
  }).filter((c) => c.kind !== 'group');
  if (conflicts.length > 0) {
    // Guided paddock-window correction. Resume re-enters executeMoveWizard
    // with the same args; the pre-flight runs again, so a residual conflict
    // simply re-opens the dialog rather than slipping through.
    openDateConflictDialog({
      conflicts,
      operationId,
      event: sourceEvent,
      onResume: () => {
        const again = () => executeMoveWizard(state, inputs, sourceEvent, operationId, farmId, _unitSys, statusEl, transferToggles, postGraze, preGraze, review, acceptZeroLength);
        if (review) review.requestConfirmation(again);
        else again();
      },
    });
    return;
  }

  let moveSucceeded=false;
  try {
    const write=()=>{
    beginBatch();
    try {
    // --- CLOSE SOURCE (Steps 1-5 of save sequence) ---

    // OI-0066: scoped moves leave the source event open for remaining groups
    // and keep their feed on the source event. Full-event moves run the
    // full close sequence as before. `isScoped`, `allOpenSourceGWs`, and
    // `sourceGWs` are hoisted to the top of executeMoveWizard for OI-0162-C
    // so the idempotency guards can read them.

    // Step 1: Create close-reading feed check if feed entries exist
    // Skipped in scoped mode — feed stays with the groups still on the source.
    const feedEntries = isScoped ? [] : getAll('eventFeedEntries').filter(e => e.eventId === sourceEvent.id);
    if(feedEntries.length && poolWritesEnabled()){
      const groups=wizardPoolGroups(sourceEvent.id,dateOut,feedTime),toggles=new Map((transferToggles||[]).map(row=>[row.key,row]));
      const readings=Object.entries(groups).map(([key,group])=>{const toggle=toggles.get(key);return {feedTypeId:group.feedTypeId,locationId:group.locationId,unit:group.unit,remainingQuantity:toggle?enteredRemainingQty(toggle):group.total};});
      writePoolCheck({operationId,eventId:sourceEvent.id,date:dateOut,time:feedTime,readings,isCloseReading:true});
    } else if (feedEntries.length) {
      const check = FeedCheckEntity.create({
        operationId,
        eventId: sourceEvent.id,
        date: dateOut,
        time: timeOut,
        isCloseReading: true,
      });
      add('eventFeedChecks', check, FeedCheckEntity.validate,
        FeedCheckEntity.toSupabaseShape, 'event_feed_checks');

      // OI-0104 + OI-0135 + OI-0136 + OI-0259: per-line close-reading
      // remainingQuantity comes from the farmer's Move/Residual choice.
      // Residual lines stamp the entered remaining. Move lines on this
      // legacy (non-pool) path still stamp 0 — there is no pool_removal to
      // take feed off the source after the check; dest carry uses entered
      // qty. Schema 48 (poolWritesEnabled) stamps entered, then transfers
      // entered.
      //
      // Fall-back for groups with no matching toggle (should not happen since
      // transferToggles is built from the same feedGroups earlier in the render
      // pass): treat as Move, remainingQuantity = 0.
      const toggleByKey = new Map((transferToggles || []).map(tog => [tog.key, tog]));
      const liveRemainingWrite = getLiveRemainingForMove(sourceEvent.id);
      const feedGroups = {};
      for (const entry of feedEntries) {
        const key = `${entry.batchId}|${entry.locationId}`;
        if (!feedGroups[key]) {
          feedGroups[key] = {
            batchId: entry.batchId,
            locationId: entry.locationId,
            total: liveRemainingWrite[key] ?? 0,
          };
        }
      }
      for (const [groupKey, group] of Object.entries(feedGroups)) {
        const toggle = toggleByKey.get(groupKey);
        let remaining = 0;
        if (toggle) {
          const split = splitAmounts(toggle);
          remaining = split.close;
        }
        const checkItem = FeedCheckItemEntity.create({
          operationId,
          feedCheckId: check.id,
          batchId: group.batchId,
          locationId: group.locationId,
          remainingQuantity: remaining,
        });
        add('eventFeedCheckItems', checkItem, FeedCheckItemEntity.validate,
          FeedCheckItemEntity.toSupabaseShape, 'event_feed_check_items');

        // OI-0104 placeholder for OI-0092: when the farmer elects to leave the
        // remaining feed as residual, log a capture signal so the future residual-
        // deposit → fertility-ledger path (OI-0092) can consume it. Real ledger
        // write (table/column TBD per OI-0092) lands in a follow-up PR.
        if (toggle && splitAmounts(toggle).residual.value > 0) {
          logger.info('residual-capture', 'feed left as residual on close', {
            eventId: sourceEvent.id,
            batchId: group.batchId,
            locationId: group.locationId,
            remainingQty: remaining,
            closeReadingCheckItemId: checkItem.id,
          });
        }
      }
    }

    // Step 3: Close group windows (OI-0091 — live values stamped).
    // OI-0066: scoped move closes only the one GW; full event move closes all.
    // OI-0162-C: `allOpenSourceGWs` and `sourceGWs` are hoisted to the
    // top of executeMoveWizard (used by the refuse-to-act guards).
    // Snapshot before closing so the destination write has live values.
    const sourceGroupState = [];
    {
      const memberships = getAll('animalGroupMemberships');
      const animals = getAll('animals');
      const animalClasses = getAll('animalClasses');
      const animalWeightRecords = getAll('animalWeightRecords');
      for (const gw of sourceGWs) {
        const liveHead = getLiveWindowHeadCount(gw, { memberships, animals, now: dateOut });
        const liveAvg = getLiveWindowAvgWeight(gw, { memberships, animals, animalClasses, animalWeightRecords, now: dateOut });
        sourceGroupState.push({ groupId: gw.groupId, operationId: gw.operationId, headCount: liveHead, avgWeightKg: liveAvg });
      }
    }
    const paddockPlan = willCloseSourcePaddocks
      ? classifyPaddockWindowsForClose(
        getAll('eventPaddockWindows').filter((w) => w.eventId === sourceEvent.id),
        dateOut, timeOut,
      )
      : { toClose: [], toClamp: [] };
    applyGroupWindowClosePlan(windowPlan, dateOut, timeOut, {
      acceptZeroLength,
      paddockClamps: paddockPlan.toClamp,
    });
    // OI-0090: if a source group is now empty (e.g., all animals were culled
    // mid-event), surface the archive prompt.
    const emptiedSourceGroups = sourceGroupState.filter(s => s.headCount < 1).map(s => s.groupId);
    for (const gid of emptiedSourceGroups) maybeShowEmptyGroupPrompt(gid);

    // OI-0066: the source event stays open as long as at least one group
    // window on it is still open. Only close the event and its paddock
    // windows when the last group leaves.
    const remainingOpenGWs = allOpenSourceGWs.filter(w => w.id !== state.scopedGroupWindowId || !isScoped)
      .filter(w => !sourceGWs.some(closed => closed.id === w.id));
    const lastGroupLeaving = remainingOpenGWs.length === 0;

    if (lastGroupLeaving) {
      // Step 2: Close all open paddock windows (OI-0095: route through closePaddockWindow).
      // Closed paddock windows that outlive the close were already clamped in
      // the group-window batch above.
      for (const pw of paddockPlan.toClose) {
        closePaddockWindow(pw.locationId, sourceEvent.id, dateOut, timeOut);
        // Skip an empty close observation on a 100% stored or confinement window.
        const isInactiveForage = isNoPasturePw(pw) || isConfinementLocation(getById('locations', pw.locationId));
        const rawValues = postGraze ? postGraze.getValues() : {};
        const values = isInactiveForage ? (({ tramplePct: _drop, ...rest }) => rest)(rawValues) : rawValues;
        if (isInactiveForage && observationPayloadEmpty(values)) continue;
        createObservation(operationId, pw.locationId, 'close', pw.id, windowBoundaryIso({ dateClosed: dateOut, timeClosed: timeOut }, 'close'), values);
      }

      // Step 4: Set source event date_out.
      update('events', sourceEvent.id, {
        dateOut,
        timeOut,
      }, EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    }
    // else (scoped move with groups still remaining): source event stays
    // open, paddock windows stay open, other groups keep grazing.

    // Step 5: Close observations already created above (when applicable)

    // --- CREATE DESTINATION (Steps 6-9) ---

    if (state.destType === 'new') {
      // R2: a self-owned destination opens at exactly the close instant.
      const dateIn = selfOwnedDest ? tiedOpenTimes(dateOut, timeOut).dateIn : (inputs.dateIn.value || dateOut);
      const timeIn = selfOwnedDest ? tiedOpenTimes(dateOut, timeOut).timeIn : (inputs.timeIn.value || null);

      // Steps 6 + 7 + 9 — create the destination event, paddock window,
      // group windows, and the open paddock observation. OI-0122:
      // sourceEventId is always set on rotations (same-farm AND cross-farm)
      // so DMI-8 chart's date-routing bridge can reach back to the prior
      // event. OI-0091: live head/avg values are captured into
      // sourceGroupState above, so the destination GW writes use the
      // as-of-close-out snapshot.
      if (state.confinementFields) {
        const read = state.confinementFields.read();
        state.confinementReason = read.confinementReason;
        state.confinementNote = read.confinementNote;
      }
      const { newEvent } = createDestinationEvent({
        state,
        operationId,
        farmId,
        sourceEventId: sourceEvent.id,
        dateIn,
        timeIn,
        groupSnapshots: sourceGroupState,
        preGrazeValues: state.noPasture ? null : (preGraze ? preGraze.getValues() : {}),
      });

      // Step 8: Feed transfer — only 'move' lines write a destination delivery row.
      // 'residual' lines are already captured by the close-reading remainingQuantity
      // stamp above (Step 1); the fertility-ledger write lands with OI-0092.
      // scoped-remaining: no transfer UI, and do not call transferWizardPools
      // or the non-pool Move write. Do not key this off bare isScoped —
      // scoped-last must still transfer. When no transfer UI was shown,
      // transferToggles is empty and the write is skipped.
      const canTransferFeed = shouldTransferWizardFeed(
        deriveMoveWizardMode(state.scopedGroupWindowId, allOpenSourceGWs),
        transferToggles,
      );
      if (canTransferFeed && poolWritesEnabled()) {
        transferWizardPools(transferToggles,sourceEvent,newEvent.id,feedDestinationId(state),operationId,dateOut,feedTime,{date:dateIn,time:timeIn});
      } else if (canTransferFeed) {
        for (const toggle of transferToggles) {
          if (!(enteredMovedQty(toggle) > 0)) continue;
          const transferEntry = FeedEntryEntity.create({
            operationId,
            eventId: newEvent.id,
            batchId: toggle.batchId,
            locationId: feedDestinationId(state),
            date: dateIn,
            time: timeIn,
            quantity: enteredMovedQty(toggle),
            sourceEventId: sourceEvent.id,
          });
          add('eventFeedEntries', transferEntry, FeedEntryEntity.validate,
            FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
        }
      }

    } else {
      // Join existing event — add group windows (OI-0091: live values, duplicate-open guard)
      joinExistingEvent({
        operationId,
        existingEventId: state.existingEventId,
        groupSnapshots: sourceGroupState,
        dateJoined: dateOut,
        timeJoined: timeOut,
        logCategory: 'move-wizard',
      });
      const canTransferFeed = shouldTransferWizardFeed(
        deriveMoveWizardMode(state.scopedGroupWindowId, allOpenSourceGWs),
        transferToggles,
      );
      if (canTransferFeed && poolWritesEnabled()) {
        transferWizardPools(transferToggles,sourceEvent,state.existingEventId,state.feedLocationId,operationId,dateOut,feedTime);
      }
    }

    // Group overlap prevention (a): end the ticked prior stays at the arrival.
    {
      const arrival = state.destType === 'new'
        ? (selfOwnedDest ? tiedOpenTimes(dateOut, timeOut) : { dateIn: inputs.dateIn.value || dateOut, timeIn: inputs.timeIn.value || null })
        : { dateIn: dateOut, timeIn: timeOut };
      const priors = findPriorWindowsToEnd({
        groupIds: sourceGWs.map((w) => w.groupId),
        startDate: arrival.dateIn,
        startTime: arrival.timeIn,
        excludeEventIds: [sourceEvent.id, state.destType === 'join' ? state.existingEventId : null],
      }).filter((w) => !state.priorDeclined.has(w.id));
      if (priors.length) applyPriorWindowEnds(priors, arrival.dateIn, arrival.timeIn, { operationId });
    }

    return sourceEvent.id;
    } finally {
      endBatch();
    }
    };
    if(poolWritesEnabled() && !review)runDurableWrite(state.executionKey,write);else write();
    moveSucceeded=true;

    // OI-0162-B: success path — wizard closes from the finally block.
  } catch (err) {
    if(poolWritesEnabled())statusEl.textContent=err.message;
    // OI-0162-B Layer 2 — log + toast + finally-close. Pre-OI-0162 the
    // catch handler appended the error message to `statusEl` and left the
    // wizard open, but partial commits had already landed (source closed,
    // destination event created with zero group windows, etc.). The user
    // saw "the wizard is still open with an error" and re-clicked Save
    // (Bug C territory). Now: log with full context, surface the toast so
    // the user knows to review the source + destination, and let the
    // finally block close the wizard so a re-click can't compound the
    // partial commit.
    logger.error('move-wizard', err && err.message ? err.message : String(err), {
      sourceEventId: sourceEvent.id,
      operationId,
      farmId,
      destFarmId: state.destFarmId,
      locationId: state.locationId,
      scopedGroupWindowId: state.scopedGroupWindowId,
    });
    showToast(t('event.moveWizardSaveErrorToast'), 'move-wizard-save-error-toast');
    if (review) throw err;
  } finally {
    if (!review && (!poolWritesEnabled() || moveSucceeded)) moveWizardSheet.close();
  }
}
