import { poolWritesEnabled, liveFeedPools, writePoolCheck, poolExecutionKey, previewPoolCheck } from '../feed/pool-ledger.js';
import { renderPlausibilityWarnings, clearPlausibilityWarnings } from '../feed/plausibility-warning.js';
import { poolKey, poolDisplayMode } from '../../calcs/feed-pools.js';
/** @file Sub-move open/close sheets and advance strip sheet — CP-18, OI-0006. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet } from '../../ui/sheet.js';
import { getAll, getById, add, closePaddockWindow, runDurableWrite } from '../../data/store.js';
import * as PaddockWindowEntity from '../../entities/event-paddock-window.js';
import * as FeedCheckEntity from '../../entities/event-feed-check.js';
import * as FeedCheckItemEntity from '../../entities/event-feed-check-item.js';
import { createObservation, renderLocationPicker } from './index.js';
import { windowBoundaryIso } from '../../calcs/primitives/observation-timestamp.js';
import { openPaddockWindows, summedPaddockAcres } from './open-cohort.js';
import { renderPreGrazeCard } from '../observations/pre-graze-card.js';
import { renderPostGrazeCard } from '../observations/post-graze-card.js';
import { getLiveRemainingForMove } from '../../calcs/feed-state.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { isConfinementLocation, wrapInactiveForage } from './confinement-forage-ui.js';
import {
  isNoPasturePw, renderStoredFeedOnlyCheckbox, renderConfinementReasonFields,
  shouldOfferConfinementCapture, confinementCaptureVisible,
} from './no-pasture.js';
import { groupAmountText, bindPoolMassInput, poolInputCanonicalValue } from '../feed/pool-display.js';

// ---------------------------------------------------------------------------
// Sub-move open sheet (CP-18)
// ---------------------------------------------------------------------------

let submoveOpenSheet = null;

function ensureSubmoveOpenDOM() {
  if (document.getElementById('submove-open-sheet-wrap')) return;
  document.body.appendChild(el('div', { className: 'sheet-wrap', id: 'submove-open-sheet-wrap', style: { zIndex: '210' } }, [
    el('div', { className: 'sheet-backdrop', onClick: () => submoveOpenSheet?.close() }),
    el('div', { className: 'sheet-panel', id: 'submove-open-sheet-panel' }),
  ]));
}

export function openSubmoveOpenSheet(evt, operationId) {
  ensureSubmoveOpenDOM();
  if (!submoveOpenSheet) {
    submoveOpenSheet = new Sheet('submove-open-sheet-wrap');
  }

  const panel = document.getElementById('submove-open-sheet-panel');
  if (!panel) return;
  clear(panel);

  const locations = getAll('locations').filter(l => !l.archived);
  const todayStr = getLocalTodayStr();
  const selection = { locationId: null, locationIds: [] };
  const inputs = {};

  panel.appendChild(el('h2', { className: 'wizard-step-title' }, [t('event.openWindowTitle')]));

  // Date
  panel.appendChild(el('label', { className: 'form-label' }, [t('event.dateOpened')]));
  inputs.dateOpened = el('input', {
    type: 'date', className: 'auth-input', value: todayStr,
    'data-testid': 'submove-open-date',
  });
  panel.appendChild(inputs.dateOpened);

  // Time
  panel.appendChild(el('label', { className: 'form-label' }, [t('event.timeOpened')]));
  inputs.timeOpened = el('input', {
    type: 'time', className: 'auth-input', value: '',
    'data-testid': 'submove-open-time',
  });
  panel.appendChild(inputs.timeOpened);

  // One active pre-graze card for land locations (shared values). Each
  // confinement location stays visible but inactive and gets no observation.
  const farmSettings = getAll('farmSettings')[0] || null;
  const preGraze = renderPreGrazeCard({ farmSettings, paddockAcres: null, initialValues: {} });
  // OI-0256 Lv1: 100% stored feed (bale grazing) for paddocks opened in this Save.
  let noPastureFlag = false;
  const storedFeedOnly = renderStoredFeedOnlyCheckbox({
    checked: false,
    testId: 'submove-open-no-pasture',
    onChange: (v) => {
      noPastureFlag = v;
      renderPreGrazeCards();
      syncSubmoveConfinement();
    },
  });
  let confinementFields = null;
  function syncSubmoveConfinement() {
    if (!confinementFields) return;
    confinementFields.setVisible(confinementCaptureVisible(noPastureFlag, selectedIds(), null));
  }
  const preGrazeWrap = el('div', { 'data-testid': 'submove-open-pregraze' }, [preGraze.container]);
  function selectedIds() {
    return selection.locationIds.length ? selection.locationIds : (selection.locationId ? [selection.locationId] : []);
  }
  function landIds() {
    // Sk1: when no_pasture, treat like confinement for residual prompts.
    if (noPastureFlag) return [];
    return selectedIds().filter(id => !isConfinementLocation(getById('locations', id)));
  }
  function renderPreGrazeCards() {
    preGrazeWrap.querySelectorAll('.confinement-forage-inactive').forEach(node => node.remove());
    const confinement = selectedIds().filter(id => isConfinementLocation(getById('locations', id)));
    if (landIds().length || !selectedIds().length) {
      if (!preGraze.container.isConnected) preGrazeWrap.insertBefore(preGraze.container, preGrazeWrap.firstChild);
      if (landIds().length) preGraze.setPaddockAcres(summedPaddockAcres(landIds()));
    } else if (preGraze.container.parentNode === preGrazeWrap) {
      preGraze.container.remove();
    }
    for (const id of confinement) {
      const loc = getById('locations', id);
      const card = renderPreGrazeCard({ farmSettings, paddockAcres: loc?.acres ?? null, initialValues: {} });
      const node = el('div', {}, [el('div', { className: 'form-label' }, [loc?.name || id]), card.container]);
      preGrazeWrap.appendChild(wrapInactiveForage(node, `submove-open-pregraze-inactive-${id}`));
    }
  }

  // Location picker
  panel.appendChild(el('label', { className: 'form-label' }, [t('event.selectLocation')]));
  const locPickerEl = el('div', { 'data-testid': 'submove-open-location-picker' });
  renderLocationPicker(locPickerEl, locations, selection, {
    multi: true,
    onSelect: () => { renderPreGrazeCards(); syncSubmoveConfinement(); },
  });
  panel.appendChild(locPickerEl);
  panel.appendChild(storedFeedOnly.container);
  if (shouldOfferConfinementCapture(operationId, null)) {
    confinementFields = renderConfinementReasonFields({ visible: false, testIdPrefix: 'submove-open' });
    panel.appendChild(confinementFields.container);
  }
  panel.appendChild(preGrazeWrap);

  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'submove-open-status' });
  panel.appendChild(statusEl);

  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: 'var(--space-5)' } }, [
    el('button', {
      className: 'btn btn-green',
      'data-testid': 'submove-open-save',
      onClick: () => {
        clear(statusEl);
        const locationIds = selection.locationIds.length
          ? selection.locationIds.slice()
          : (selection.locationId ? [selection.locationId] : []);
        if (!locationIds.length) {
          statusEl.appendChild(el('span', {}, [t('event.selectLocation')]));
          return;
        }
        if (landIds().length) {
          const pgv = preGraze.validate();
          if (!pgv.valid) { statusEl.appendChild(el('span', {}, [pgv.errors.join(', ')])); return; }
        }
        try {
          // Neighbors opened in this Save. Does not retitle the event,
          // move the group, or rewrite windows that are already open.
          const confinement = confinementFields ? confinementFields.read() : { confinementReason: null, confinementNote: null };
          const windows = openPaddockWindows({
            operationId,
            eventId: evt.id,
            locationIds,
            dateOpened: inputs.dateOpened.value,
            timeOpened: inputs.timeOpened.value || null,
            noPasture: noPastureFlag,
            confinementReason: confinement.confinementReason,
            confinementNote: confinement.confinementNote,
          });
          const values = landIds().length ? preGraze.getValues() : null;
          for (const pw of windows) {
            if (isConfinementLocation(getById('locations', pw.locationId))) continue;
            if (isNoPasturePw(pw)) continue; // OI-0256 Sk1
            createObservation(operationId, pw.locationId, 'open', pw.id, windowBoundaryIso(pw, 'open'), values);
          }
          submoveOpenSheet.close();
        } catch (err) {
          statusEl.appendChild(el('span', {}, [err.message]));
        }
      },
    }, [t('action.save')]),
    el('button', {
      className: 'btn btn-outline',
      'data-testid': 'submove-open-cancel',
      onClick: () => submoveOpenSheet.close(),
    }, [t('action.cancel')]),
  ]));

  submoveOpenSheet.open();
}

// ---------------------------------------------------------------------------
// Sub-move close sheet (CP-18)
// ---------------------------------------------------------------------------

let submoveCloseSheet = null;

function ensureSubmoveCloseDOM() {
  if (document.getElementById('submove-close-sheet-wrap')) return;
  document.body.appendChild(el('div', { className: 'sheet-wrap', id: 'submove-close-sheet-wrap', style: { zIndex: '210' } }, [
    el('div', { className: 'sheet-backdrop', onClick: () => submoveCloseSheet?.close() }),
    el('div', { className: 'sheet-panel', id: 'submove-close-sheet-panel' }),
  ]));
}

export function openSubmoveCloseSheet(paddockWindow, _operationId) {
  ensureSubmoveCloseDOM();
  if (!submoveCloseSheet) {
    submoveCloseSheet = new Sheet('submove-close-sheet-wrap');
  }

  const panel = document.getElementById('submove-close-sheet-panel');
  if (!panel) return;
  clear(panel);

  const windows = (Array.isArray(paddockWindow) ? paddockWindow : [paddockWindow]).filter(Boolean);
  if (!windows.length) return;
  const first = windows[0];

  const todayStr = getLocalTodayStr();
  const locName = windows
    .map((w) => getById('locations', w.locationId)?.name)
    .filter(Boolean)
    .join(', ');
  const inputs = {};

  panel.appendChild(el('h2', { className: 'wizard-step-title' }, [t('event.closeWindowTitle')]));
  panel.appendChild(el('p', { className: 'form-hint', style: { marginBottom: 'var(--space-4)' } }, [locName]));

  // Date
  panel.appendChild(el('label', { className: 'form-label' }, [t('event.dateClosed')]));
  inputs.dateClosed = el('input', {
    type: 'date', className: 'auth-input', value: todayStr,
    'data-testid': 'submove-close-date',
  });
  panel.appendChild(inputs.dateClosed);

  // Time
  panel.appendChild(el('label', { className: 'form-label' }, [t('event.timeClosed')]));
  inputs.timeClosed = el('input', {
    type: 'time', className: 'auth-input', value: '',
    'data-testid': 'submove-close-time',
  });
  panel.appendChild(inputs.timeClosed);

  const farmSettings2 = getAll('farmSettings')[0] || null;
  const postGraze = renderPostGrazeCard({ farmSettings: farmSettings2 });
  const postGrazeWrap = el('div', { 'data-testid': 'submove-close-postgraze' });
  // OI-0256 Sk1: no_pasture windows skip close residual (same as confinement).
  const landWindows = windows.filter(pw => !isConfinementLocation(getById('locations', pw.locationId)) && !isNoPasturePw(pw));
  const confinementWindows = windows.filter(pw => isConfinementLocation(getById('locations', pw.locationId)) || isNoPasturePw(pw));
  if (landWindows.length) postGrazeWrap.appendChild(postGraze.container);
  for (const pw of confinementWindows) {
    const loc = getById('locations', pw.locationId);
    const card = renderPostGrazeCard({ farmSettings: farmSettings2, hideTrample: true });
    const node = el('div', {}, [el('div', { className: 'form-label' }, [loc?.name || pw.locationId]), card.container]);
    postGrazeWrap.appendChild(wrapInactiveForage(node, `submove-close-postgraze-inactive-${pw.locationId}`));
  }
  panel.appendChild(postGrazeWrap);

  // OI-0119: forced feed-check card when the event has any stored-feed
  // deliveries. Strikes a clean actual/estimated boundary on sub-move close.
  const eventFeedEntries = getAll('eventFeedEntries').filter(fe => fe.eventId === first.eventId);
  const hasStoredFeed = eventFeedEntries.length > 0;
  const feedCheckInputs = []; // { batchId, locationId, input, unitLabel }
  if (hasStoredFeed) {
    panel.appendChild(el('div', {
      className: 'close-open-section-title',
      style: { marginTop: 'var(--space-4)' },
      'data-testid': 'submove-close-feed-check-title',
    }, [t('feed.feedCheck')]));
    panel.appendChild(el('div', { className: 'form-hint', style: { marginBottom: 'var(--space-2)' } }, [
      'Record remaining stored feed so consumption since the last check is locked in.',
    ]));

    // OI-0135: display hint reads live-remaining (most-recent feed check per
    // batch × location) so the "Delivered: N" line lines up with the value the
    // farmer is about to confirm, not the original delivery total.
    const liveRemaining = getLiveRemainingForMove(first.eventId);
    const groups = poolWritesEnabled() ? Object.fromEntries([...liveFeedPools(first.eventId)].filter(([,pool])=>windows.some(window=>window.locationId===pool.locationId)).map(([,pool])=>{const mode=poolDisplayMode(pool);return [`${pool.feedTypeId}|${pool.locationId}`,{feedTypeId:pool.feedTypeId,locationId:pool.locationId,total:pool.q??'?',unit:mode.unit,massBased:mode.massBased}];})) : {};
    for (const entry of poolWritesEnabled() ? [] : eventFeedEntries) {
      const key = `${entry.batchId}|${entry.locationId}`;
      if (!groups[key]) {
        groups[key] = {
          batchId: entry.batchId,
          locationId: entry.locationId,
          total: liveRemaining[key] ?? 0,
        };
      }
    }

    for (const group of Object.values(groups)) {
      const batch = getById('batches', group.batchId);
      const groupLoc = getById('locations', group.locationId);
      const batchName = group.feedTypeId ? getById('feedTypes',group.feedTypeId)?.name || '?' : batch ? batch.name : '?';
      const groupLocName = groupLoc ? groupLoc.name : '?';
      const remainingInput = el('input', {
        type: 'number', className: 'auth-input settings-input',
        value: '0', placeholder: '0', min: '0',
        'data-testid': `submove-close-feed-${group.feedTypeId || group.batchId}-${group.locationId}`,
      });
      bindPoolMassInput(remainingInput, 0, !!group.massBased);
      feedCheckInputs.push({ batchId: group.batchId, feedTypeId:group.feedTypeId, unit:group.unit, massBased: !!group.massBased, locationId: group.locationId, input: remainingInput });
      panel.appendChild(el('div', {
        className: 'card-inset',
        style: { marginTop: 'var(--space-2)', padding: 'var(--space-3)' },
      }, [
        el('div', { style: { fontWeight: '500', fontSize: '13px' } }, [`${batchName} \u2192 ${groupLocName}`]),
        el('div', { className: 'form-hint' }, [
          `${t('feed.feedCheckStarted')}: ${groupAmountText(group, batch?.unit)}`,
        ]),
        el('label', { className: 'form-label' }, [t('feed.feedCheckRemaining')]),
        remainingInput,
      ]));
    }
  }

  const executionKey=poolExecutionKey(first.operationId,'submove-pools');
  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'submove-close-status' });
  panel.appendChild(statusEl);
  const warningEl = el('div', { 'data-testid': 'pool-plausibility' });
  panel.appendChild(warningEl);

  const saveBtn = el('button', {
    className: 'btn btn-green',
    'data-testid': 'submove-close-save',
    onClick: () => attemptSave(false),
  }, [t('action.save')]);
  const dismissWarning=()=>{clearPlausibilityWarnings(warningEl);saveBtn.hidden=false;};
  panel.addEventListener('input',dismissWarning);
  panel.addEventListener('change',dismissWarning);
  const attemptSave=(force=false)=>{
        clear(statusEl);
        if (landWindows.length) {
          const pgv = postGraze.validate();
          if (!pgv.valid) { statusEl.appendChild(el('span', {}, [pgv.errors.join(', ')])); return; }
        }

        // OI-0119: block Save when stored feed exists and any feed-check input
        // is blank or negative.
        if (hasStoredFeed) {
          for (const item of feedCheckInputs) {
            const v = item.input.value.trim();
            if (v === '' || Number.isNaN(Number(v)) || Number(v) < 0) {
              statusEl.appendChild(el('span', {}, ['Record remaining for every delivered feed before closing.']));
              return;
            }
          }
        }

        if (!force && hasStoredFeed && feedCheckInputs.length && poolWritesEnabled()) {
          try {
            const dateClosed = inputs.dateClosed.value;
            const timeClosed = inputs.timeClosed.value || null;
            const readings = feedCheckInputs.map(row => ({
              feedTypeId: row.feedTypeId,
              locationId: row.locationId,
              remainingQuantity: poolInputCanonicalValue(row.input, row.massBased),
              unit: row.unit,
            }));
            if (readings.every(row => Number.isFinite(row.remainingQuantity) && row.remainingQuantity >= 0)) {
              const warnings = previewPoolCheck({ operationId: first.operationId, eventId: first.eventId, date: dateClosed, time: timeClosed, readings });
              if (warnings.length) {
                renderPlausibilityWarnings(warningEl, warnings, {
                  onFix: () => {
                    const firstWarning = warnings[0];
                    const row = feedCheckInputs.find(item => poolKey({ eventId: first.eventId, locationId: item.locationId, feedTypeId: item.feedTypeId }) === firstWarning.poolKey);
                    row?.input.focus();
                  },
                  onSaveAnyway: () => attemptSave(true),
                });
                saveBtn.hidden = true;
                return;
              }
            }
          } catch (err) {
            statusEl.appendChild(el('span', {}, [err.message]));
            return;
          }
        }

        try {
          const write=()=>{
          // One residual, copied onto every window this Save closes.
          // The feed check is the event's reading, written once.
          const dateClosed = inputs.dateClosed.value;
          const timeClosed = inputs.timeClosed.value || null;
          const observedAt = windowBoundaryIso({ dateClosed, timeClosed }, 'close');
          const values = landWindows.length ? postGraze.getValues() : null;
          for (const pw of windows) {
            closePaddockWindow(pw.locationId, pw.eventId, dateClosed, timeClosed);
            if (isConfinementLocation(getById('locations', pw.locationId)) || isNoPasturePw(pw)) continue;
            createObservation(pw.operationId, pw.locationId, 'close', pw.id, observedAt, values);
          }

          // OI-0119: write the feed check + items so DMI-8 converts the prior
          // interval's storedDmiKg from estimated → actual on re-read.
          if(hasStoredFeed && feedCheckInputs.length && poolWritesEnabled())writePoolCheck({operationId:first.operationId,eventId:first.eventId,date:dateClosed,time:timeClosed,readings:feedCheckInputs.map(row=>({feedTypeId:row.feedTypeId,locationId:row.locationId,remainingQuantity:poolInputCanonicalValue(row.input,row.massBased),unit:row.unit}))});
          else if (hasStoredFeed && feedCheckInputs.length) {
            const check = FeedCheckEntity.create({
              operationId: first.operationId,
              eventId: first.eventId,
              date: dateClosed,
              time: timeClosed,
              isCloseReading: false,
            });
            add('eventFeedChecks', check,
              FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
            for (const item of feedCheckInputs) {
              const checkItem = FeedCheckItemEntity.create({
                operationId: first.operationId,
                feedCheckId: check.id,
                batchId: item.batchId,
                locationId: item.locationId,
                remainingQuantity: Number(item.input.value) || 0,
              });
              add('eventFeedCheckItems', checkItem,
                FeedCheckItemEntity.validate, FeedCheckItemEntity.toSupabaseShape, 'event_feed_check_items');
            }
          }

          return first.id;
          };
          if(poolWritesEnabled())runDurableWrite(executionKey,write);else write();
          submoveCloseSheet.close();
        } catch (err) {
          statusEl.appendChild(el('span', {}, [err.message]));
        }
  };
  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: 'var(--space-5)' } }, [
    saveBtn,
    el('button', {
      className: 'btn btn-outline',
      'data-testid': 'submove-close-cancel',
      onClick: () => submoveCloseSheet.close(),
    }, [t('action.cancel')]),
  ]));

  submoveCloseSheet.open();
}

// ---------------------------------------------------------------------------
// Advance Strip (OI-0006)
// ---------------------------------------------------------------------------

let advanceStripSheet = null;

export function openAdvanceStripSheet(evt, operationId) {
  if (!advanceStripSheet) {
    advanceStripSheet = new Sheet('advance-strip-sheet-wrap');
  }

  const panel = document.getElementById('advance-strip-sheet-panel');
  if (!panel) return;
  clear(panel);

  const todayStr = getLocalTodayStr();

  // Find the open strip graze window
  const allPWs = getAll('eventPaddockWindows').filter(w => w.eventId === evt.id);
  const openStrip = allPWs.find(w => w.isStripGraze && !w.dateClosed);
  if (!openStrip) return;

  // Count strips in this group
  const stripGroupWindows = allPWs.filter(w => w.stripGroupId === openStrip.stripGroupId);
  const completedStrips = stripGroupWindows.filter(w => w.dateClosed).length;
  const currentStripNum = completedStrips + 1;
  // Estimate total from area_pct (each strip is same size)
  const totalStrips = openStrip.areaPct > 0 ? Math.round(100 / openStrip.areaPct) : 1;

  const loc = getById('locations', openStrip.locationId);
  const locName = loc ? loc.name : '';

  const inputs = {};

  panel.appendChild(el('h2', { className: 'wizard-step-title' }, [t('event.advanceStrip')]));
  panel.appendChild(el('p', { className: 'form-hint', style: { marginBottom: 'var(--space-4)' } }, [
    t('event.stripOf', { current: currentStripNum, total: totalStrips }) + ' — ' + locName,
  ]));

  // Phase 1: Close current strip
  const closeSection = el('div', { className: 'close-open-section' }, [
    el('div', { className: 'close-open-section-title' }, [t('event.closeWindow')]),
  ]);
  closeSection.appendChild(el('label', { className: 'form-label' }, [t('event.dateClosed')]));
  inputs.dateClosed = el('input', {
    type: 'date', className: 'auth-input', value: todayStr,
    'data-testid': 'advance-strip-date-closed',
  });
  closeSection.appendChild(inputs.dateClosed);
  closeSection.appendChild(el('label', { className: 'form-label' }, [t('event.timeClosed')]));
  inputs.timeClosed = el('input', {
    type: 'time', className: 'auth-input', value: '',
    'data-testid': 'advance-strip-time-closed',
  });
  closeSection.appendChild(inputs.timeClosed);
  panel.appendChild(closeSection);

  // Phase 2: Open next strip (if not ending early)
  const openSection = el('div', { className: 'close-open-section' }, [
    el('div', { className: 'close-open-section-title' }, [t('event.openWindow')]),
  ]);
  openSection.appendChild(el('label', { className: 'form-label' }, [t('event.dateOpened')]));
  inputs.dateOpened = el('input', {
    type: 'date', className: 'auth-input', value: todayStr,
    'data-testid': 'advance-strip-date-opened',
  });
  openSection.appendChild(inputs.dateOpened);
  openSection.appendChild(el('label', { className: 'form-label' }, [t('event.timeOpened')]));
  inputs.timeOpened = el('input', {
    type: 'time', className: 'auth-input', value: '',
    'data-testid': 'advance-strip-time-opened',
  });
  openSection.appendChild(inputs.timeOpened);
  let advanceConfinementFields = null;
  if (shouldOfferConfinementCapture(operationId, openStrip)) {
    advanceConfinementFields = renderConfinementReasonFields({
      reason: openStrip.confinementReason,
      note: openStrip.confinementNote,
      visible: confinementCaptureVisible(
        isNoPasturePw(openStrip),
        [openStrip.locationId],
        openStrip,
      ),
      testIdPrefix: 'advance-strip',
    });
    openSection.appendChild(advanceConfinementFields.container);
  }
  panel.appendChild(openSection);

  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'advance-strip-status' });
  panel.appendChild(statusEl);

  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: 'var(--space-5)' } }, [
    el('button', {
      className: 'btn btn-green',
      'data-testid': 'advance-strip-save',
      onClick: () => {
        clear(statusEl);
        try {
          // OI-0095: Advance Strip is the architectural exemplar for paddock splits.
          // Route the close through closePaddockWindow so the helper contract is uniform;
          // the open half uses add() directly because this UI lets the farmer enter
          // distinct close/open dates (e.g., strip grazing with a gap between strips).
          const { closedId } = closePaddockWindow(
            openStrip.locationId,
            evt.id,
            inputs.dateClosed.value,
            inputs.timeClosed.value || null,
          );
          if (closedId && !(isConfinementLocation(getById('locations', openStrip.locationId)) || isNoPasturePw(openStrip))) {
            createObservation(operationId, openStrip.locationId, 'close', closedId,
              windowBoundaryIso({ dateClosed: inputs.dateClosed.value, timeClosed: inputs.timeClosed.value || null }, 'close'));
          }

          // Open next strip window
          const advanceConfinement = advanceConfinementFields ? advanceConfinementFields.read() : { confinementReason: null, confinementNote: null };
          const advanceLoc = getById('locations', openStrip.locationId);
          const advanceApplies = isNoPasturePw(openStrip) || advanceLoc?.type === 'confinement';
          const nextPW = PaddockWindowEntity.create({
            operationId,
            eventId: evt.id,
            locationId: openStrip.locationId,
            dateOpened: inputs.dateOpened.value,
            timeOpened: inputs.timeOpened.value || null,
            isStripGraze: true,
            stripGroupId: openStrip.stripGroupId,
            areaPct: openStrip.areaPct,
            confinementReason: advanceApplies ? advanceConfinement.confinementReason : null,
            confinementNote: advanceApplies ? advanceConfinement.confinementNote : null,
          });
          add('eventPaddockWindows', nextPW, PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
          createObservation(operationId, openStrip.locationId, 'open', nextPW.id, windowBoundaryIso(nextPW, 'open'));

          advanceStripSheet.close();
        } catch (err) {
          statusEl.appendChild(el('span', {}, [err.message]));
        }
      },
    }, [t('event.advanceStrip')]),
    el('button', {
      className: 'btn btn-outline',
      'data-testid': 'advance-strip-end-early',
      onClick: () => {
        clear(statusEl);
        try {
          // OI-0095: terminal close (end strip graze early) — route through closePaddockWindow.
          closePaddockWindow(
            openStrip.locationId,
            evt.id,
            inputs.dateClosed.value,
            inputs.timeClosed.value || null,
          );
          if (!(isConfinementLocation(getById('locations', openStrip.locationId)) || isNoPasturePw(openStrip))) {
            createObservation(operationId, openStrip.locationId, 'close', openStrip.id,
              windowBoundaryIso({ dateClosed: inputs.dateClosed.value, timeClosed: inputs.timeClosed.value || null }, 'close'));
          }
          advanceStripSheet.close();
        } catch (err) {
          statusEl.appendChild(el('span', {}, [err.message]));
        }
      },
    }, [t('event.endStripEarly')]),
    el('button', {
      className: 'btn btn-outline',
      'data-testid': 'advance-strip-cancel',
      onClick: () => advanceStripSheet.close(),
    }, [t('action.cancel')]),
  ]));

  advanceStripSheet.open();
}
