import { reviewSave, inputField, stateField, observationField } from '../assistant/entry-review.js';
import { bindEntryFields } from '../assistant/entry-fields.js';
import { PLACE_ENTRY_FIELDS } from './place-wizard-entry-fields.js';
/** @file Place wizard — OI-0163.
 *
 * Entry point for placing an unplaced group on a destination paddock or
 * adding it to an existing event. Lives separately from `move-wizard.js`
 * so the place flow has no notion of a parent event — the seam is enforced
 * at the file boundary, not by null checks. Step 1 + Step 2 + the
 * destination-creation helpers are imported from `wizard-shared.js`; this
 * orchestrator builds Step 3 (open destination only) and runs steps 6/7/9
 * of V2_UX_FLOWS.md §1.6 on Save (no close, no feed transfer).
 *
 * See OPEN_ITEMS.md → OI-0163 for full design rationale (option-2 split).
 */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet, ensureSheetDOM } from '../../ui/sheet.js';
import { getAll, getById, beginBatch, endBatch } from '../../data/store.js';
import { findPriorWindowsToEnd, renderPriorWindowOffers, acceptedOfferGroupIds, applyPriorWindowEnds } from './prior-window-offer.js';
import { getLiveWindowHeadCount, getLiveWindowAvgWeight } from '../../calcs/window-helpers.js';
import { logger } from '../../utils/logger.js';
import { renderPreGrazeCard } from '../observations/pre-graze-card.js';
import {
  renderStoredFeedOnlyCheckbox, renderConfinementReasonFields,
  shouldOfferConfinementCapture, confinementCaptureVisible,
} from './no-pasture.js';
import { showToast } from '../../ui/toast.js';
import {
  renderStep1, renderStep2, createDestinationEvent, joinExistingEvent,
  destinationLocationIds, summedPaddockAcres,
} from './wizard-shared.js';
import { openLocationNames } from './open-cohort.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import {
  findGroupDayOverlaps,
  overlapWarningText,
  renderOverlapWarning,
} from './window-integrity.js';

let placeWizardSheet = null;

const SHEET_SHELL = {
  wrapId: 'place-wizard-sheet-wrap',
  panelId: 'place-wizard-sheet-panel',
  zIndex: '210',
  onBackdropClick: () => placeWizardSheet?.close(),
};

/**
 * Open the place wizard for an unplaced group.
 *
 * @param {string} groupId
 * @param {string} operationId
 * @param {string} farmId - operation's active farm; used as the Step 2
 *   farm-chip default
 */
export function openPlaceWizard(groupId, operationId, farmId, options = {}) {
  if (options.review && getAll('eventGroupWindows').some(window => window.groupId === groupId && !window.dateLeft)) throw new Error('group-already-placed');
  // Pre-open empty-group guard. A group with zero active memberships has
  // nothing to place; surface a toast and abort instead of letting the
  // wizard open onto a no-op Save (the destination GW write would skip
  // because headCount < 1, leaving the destination event/paddock with
  // zero groups attached).
  const memberships = getAll('animalGroupMemberships').filter(m => m.groupId === groupId && !m.dateLeft);
  if (memberships.length === 0) {
    showToast(t('group.placeEmptyGroupWarning'));
    return;
  }

  ensureSheetDOM(SHEET_SHELL);
  if (!placeWizardSheet) {
    placeWizardSheet = new Sheet('place-wizard-sheet-wrap');
  }

  const panel = document.getElementById('place-wizard-sheet-panel');
  if (!panel) return;
  clear(panel);

  const group = getById('groups', groupId);
  const todayStr = getLocalTodayStr();

  const state = {
    step: 1,
    groupId,
    destType: null,
    locationId: null,
    locationIds: [],
    existingEventId: null,
    destFarmId: farmId,
    stripGraze: false,
    noPasture: false,
    stripSizePct: 100,
    stripCount: 1,
    dateIn: todayStr,
    timeIn: '',
    // Group overlap prevention (a): prior-stay offers the farmer unticked (window ids).
    priorDeclined: new Set(),
    // No close-side fields. Place flow has nothing to vacate, so dateOut /
    // timeOut / dateInTouched / timeInTouched do not exist on this state.
  };

  state.assistantReview = !!options.review;
  const seed = options.initialFields || {};
  for (const key of ['destType','locationId','locationIds','existingEventId','destFarmId','stripGraze','stripSizePct','stripCount','noPasture','dateIn','timeIn']) if (Object.hasOwn(seed,key)) state[key] = seed[key];
  if (options.review && ['new','join'].includes(state.destType)) state.step = 3;
  function render() {
    clear(panel);

    panel.appendChild(el('div', { className: 'wiz-dots' }, [
      el('span', { className: `wiz-dot${state.step >= 1 ? ' active' : ''}${state.step > 1 ? ' done' : ''}` }),
      el('span', { className: `wiz-dot${state.step >= 2 ? ' active' : ''}${state.step > 2 ? ' done' : ''}` }),
      el('span', { className: `wiz-dot${state.step >= 3 ? ' active' : ''}` }),
    ]));

    if (state.step === 1) {
      renderStep1(
        panel, state, render,
        () => placeWizardSheet?.close(),
        t('event.placeStep1Title', { group: group?.name || '' }),
      );
    } else if (state.step === 2) {
      // Pass null as the source so the existing-events filter in shared
      // step 2 includes every open event (place flow has no event to
      // exclude from the candidate list).
      renderStep2(panel, state, render, operationId, null);
    } else {
      renderStep3(panel, state, group, operationId, farmId, render, options);
    }
  }

  render();
  placeWizardSheet.open();
}

function renderStep3(panel, state, group, operationId, farmId, parentRender, options = {}) {
  const inputs = {};

  const destIds = state.destType === 'new' ? destinationLocationIds(state) : [];
  const destLocs = destIds.map((id) => getById('locations', id)).filter(Boolean);
  const allDestLand = destLocs.length > 0 && destLocs.every((l) => l.type === 'land');

  // Title: "Open at {location}" for new, "Add {group} to {location}" for
  // join. The join target's location comes from the existing event's open
  // paddock window (every active event has at least one).
  let titleText;
  if (state.destType === 'new') {
    const names = destLocs.map((l) => l.name).filter(Boolean).join(', ');
    titleText = t('event.placeStep3Title', { location: names });
  } else {
    const joinNames = openLocationNames(state.existingEventId).join(', ');
    titleText = t('event.placeStep3TitleJoin', { group: group?.name || '', location: joinNames });
  }
  panel.appendChild(el('h2', {
    className: 'wizard-step-title',
    'data-testid': 'place-wizard-step-3-title',
  }, [titleText]));

  const openSection = el('div', { className: 'close-open-section' }, [
    el('div', { className: 'close-open-section-title' }, [t('event.openDest')]),
  ]);

  openSection.appendChild(el('label', { className: 'form-label' }, [t('event.dateIn')]));
  inputs.dateIn = el('input', {
    type: 'date', className: 'auth-input', value: state.dateIn,
    'data-testid': 'place-wizard-date-in',
  });
  inputs.dateIn.addEventListener('input', () => { state.dateIn = inputs.dateIn.value; });
  openSection.appendChild(inputs.dateIn);

  openSection.appendChild(el('label', { className: 'form-label' }, [t('event.timeIn')]));
  inputs.timeIn = el('input', {
    type: 'time', className: 'auth-input', value: state.timeIn,
    'data-testid': 'place-wizard-time-in',
  });
  inputs.timeIn.addEventListener('input', () => { state.timeIn = inputs.timeIn.value; });
  openSection.appendChild(inputs.timeIn);

  // OI-0256 Lv1 checkbox on new land destinations.
  if (state.destType === 'new' && allDestLand) {
    const storedFeedOnly = renderStoredFeedOnlyCheckbox({
      checked: !!state.noPasture,
      testId: 'place-wizard-no-pasture',
      onChange: (v) => { state.noPasture = v; parentRender(); },
    });
    openSection.appendChild(storedFeedOnly.container);
  }
  if (state.destType === 'new' && shouldOfferConfinementCapture(operationId, null)) {
    const fields = renderConfinementReasonFields({
      reason: state.confinementReason,
      note: state.confinementNote,
      visible: confinementCaptureVisible(!!state.noPasture, destIds, null),
      testIdPrefix: 'place-wizard',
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
  } else if (state.destType === 'new') {
    state.confinementFields = null;
  }

  // Pre-graze card — only on new + land. Confinement destinations (no
  // residual-height meaning), join branch, and OI-0256 Sk1 no_pasture skip it.
  let preGraze = null;
  const farmSettings = getAll('farmSettings')[0] || null;
  if (state.destType === 'new' && allDestLand && !state.noPasture) {
    preGraze = renderPreGrazeCard({
      farmSettings,
      paddockAcres: summedPaddockAcres(destIds),
      initialValues: options.initialFields?.preGraze || {},
    });
    preGraze.container.setAttribute('data-testid', 'place-wizard-pre-graze-card');
    openSection.appendChild(preGraze.container);
  }

  panel.appendChild(openSection);

  const overlapWarningEl = el('div', {
    className: 'form-hint',
    'data-testid': 'place-wizard-overlap-warning',
    hidden: 'true',
    style: { color: 'var(--amber-d)', marginTop: 'var(--space-3)' },
  });
  const priorOfferEl = el('div', { 'data-testid': 'place-wizard-prior-offers', hidden: 'true', style: { marginTop: 'var(--space-3)' } });
  const refreshOverlapWarning = () => {
    const dateIn = inputs.dateIn.value || state.dateIn;
    const priors = placePriorWindows(state, dateIn, inputs.timeIn.value || null);
    renderPriorWindowOffers(priorOfferEl, priors, state.priorDeclined, refreshOverlapWarning, 'place-wizard-prior-offer');
    // A ticked "end that stay" offer replaces the two-places warning.
    const overlaps = acceptedOfferGroupIds(priors, state.priorDeclined).has(state.groupId) ? [] : findGroupDayOverlaps(
      { groupId: state.groupId, dateJoined: dateIn, dateLeft: null },
      { todayStr: getLocalTodayStr() },
    );
    const first = overlaps[0];
    renderOverlapWarning(overlapWarningEl, first ? overlapWarningText({
      start: first.start,
      end: first.end,
      eventLabel: first.eventLabel,
    }) : '');
  };
  inputs.dateIn.addEventListener('input', refreshOverlapWarning);
  inputs.timeIn.addEventListener('input', refreshOverlapWarning);
  panel.appendChild(priorOfferEl);
  panel.appendChild(overlapWarningEl);
  refreshOverlapWarning();

  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'place-wizard-status' });
  panel.appendChild(statusEl);

  const saveBtn = el('button', {
    className: 'btn btn-green',
    'data-testid': 'place-wizard-save',
  }, [t('action.done')]);
  saveBtn.addEventListener('click', reviewSave(options.review, () => {
    executePlaceWizard(state, inputs, group, operationId, farmId, statusEl, preGraze, saveBtn);
  }));

  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: 'var(--space-5)' } }, [
    el('button', {
      className: 'btn btn-outline',
      onClick: () => { state.step = 2; parentRender(); },
    }, [t('action.back')]),
    saveBtn,
  ]));
  const fields = { dateIn: inputField(inputs.dateIn),timeIn: inputField(inputs.timeIn) };
  for (const key of ['destType','locationId','locationIds','existingEventId','destFarmId','stripGraze','stripSizePct','stripCount','noPasture']) fields[key] = stateField(state,key);
  if (preGraze) fields.preGraze = observationField(preGraze);
  options.review?.bind({ ui: 'Place wizard',close: () => placeWizardSheet.close(),onError: () => { saveBtn.disabled = false; },entityType: 'events',status: statusEl,fields: bindEntryFields(PLACE_ENTRY_FIELDS, fields),savedRecordId: () => state.destType === 'join' ? state.existingEventId : null });

}

/** Group overlap prevention (a): prior stays of the placed group that run past the new start. */
function placePriorWindows(state, dateIn, timeIn) {
  return findPriorWindowsToEnd({
    groupIds: [state.groupId],
    startDate: dateIn,
    startTime: timeIn,
    excludeEventIds: [state.destType === 'join' ? state.existingEventId : null],
  });
}

function executePlaceWizard(state, inputs, group, operationId, farmId, statusEl, preGraze, saveBtn) {
  clear(statusEl);
  statusEl.className = 'auth-error';

  const dateIn = inputs.dateIn.value;
  const timeIn = inputs.timeIn.value || null;

  if (preGraze) {
    const pv = preGraze.validate();
    if (!pv.valid) {
      statusEl.appendChild(el('span', {}, [t('event.placeNotSaved', { reason: pv.errors.join(', ') })]));
      return;
    }
  }

  if (!dateIn) {
    statusEl.appendChild(el('span', {}, [t('validation.closeDateRequired')]));
    return;
  }

  if (saveBtn) saveBtn.disabled = true;

  // Live recompute head + avg weight as of dateIn for the placed group.
  // We synthesize a minimal "live window" descriptor so the OI-0091 helpers
  // (`getLiveWindowHeadCount` / `getLiveWindowAvgWeight`) can do their job
  // without us duplicating the membership / weight-record logic.
  const fakeWindow = { groupId: state.groupId, dateLeft: null };
  const memberships = getAll('animalGroupMemberships');
  const animals = getAll('animals');
  const animalClasses = getAll('animalClasses');
  const animalWeightRecords = getAll('animalWeightRecords');
  const headCount = getLiveWindowHeadCount(fakeWindow, { memberships, animals, now: dateIn });
  const avgWeightKg = getLiveWindowAvgWeight(fakeWindow, {
    memberships, animals, animalClasses, animalWeightRecords, now: dateIn,
  });
  // Refuse before any write. A head count of 0 used to skip the group window
  // and still create the event, then close the wizard. An average of 0 fails
  // the group-window validator after that event already exists.
  if (!(headCount >= 1)) {
    statusEl.appendChild(el('span', {}, [t('event.placeNotSaved', { reason: t('validation.headCountMin') })]));
    if (saveBtn) saveBtn.disabled = false;
    return;
  }
  if (!(avgWeightKg > 0)) {
    statusEl.appendChild(el('span', {}, [t('event.placeNotSaved', { reason: t('validation.avgWeightRequired') })]));
    if (saveBtn) saveBtn.disabled = false;
    return;
  }
  const groupSnapshots = [{ groupId: state.groupId, headCount, avgWeightKg }];

  const priorEnds = placePriorWindows(state, dateIn, timeIn).filter((w) => !state.priorDeclined.has(w.id));
  try {
    beginBatch();
    try {
    if (state.destType === 'new') {
      // Steps 6 + 7 + 9 — destination event, paddock window, group window,
      // and the open paddock observation when on land. The helper writes
      // the new event row with no parent link by default (we pass nothing
      // through; the seam is enforced by omission, not by null).
      if (state.confinementFields) {
        const read = state.confinementFields.read();
        state.confinementReason = read.confinementReason;
        state.confinementNote = read.confinementNote;
      }
      createDestinationEvent({
        state,
        operationId,
        farmId,
        dateIn,
        timeIn,
        groupSnapshots,
        // Pre-graze observation: only when a card was rendered (new + land).
        // Confinement and join branches pass null so the helper skips the
        // observation write entirely.
        preGrazeValues: preGraze ? preGraze.getValues() : null,
      });
    } else {
      // Join existing event — single group window write.
      joinExistingEvent({
        operationId,
        existingEventId: state.existingEventId,
        groupSnapshots,
        dateJoined: dateIn,
        timeJoined: timeIn,
        logCategory: 'place-wizard',
      });
    }
    // Group overlap prevention (a): end the ticked prior stays at the new start.
    if (priorEnds.length) applyPriorWindowEnds(priorEnds, dateIn, timeIn, { operationId });
    } finally {
      endBatch();
    }

    if (!state.assistantReview) placeWizardSheet?.close();
  } catch (err) {
    logger.error('place-wizard', 'Save failed', {
      error: err && err.message ? err.message : String(err),
      groupId: state.groupId,
      operationId,
      destType: state.destType,
      locationId: state.locationId,
      existingEventId: state.existingEventId,
    });
    statusEl.appendChild(el('span', {}, [
      t('event.placeWizardSaveError', { error: err && err.message ? err.message : String(err) }),
    ]));
    if (saveBtn) saveBtn.disabled = false;
  }
}
