/** @file Adjust weights — explicit Save for one closed group window's average weight. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet, ensureSheetDOM, resetSheetScrollLock } from '../../ui/sheet.js';
import { showToast } from '../../ui/toast.js';
import { getAll, getById, update } from '../../data/store.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { formatMeasure, shortUnit } from '../../utils/units.js';
import { formatShortDate } from '../../utils/date-format.js';
import * as GroupWindowEntity from '../../entities/event-group-window.js';
import {
  closedWindowDmiKgDay,
  dmiDeltaLabel,
  manualWeightToKg,
  previewClosedWindowWeight,
  weightDeltaLabel,
  weightInputValue,
  weightsMatchOnScreen,
} from '../../calcs/past-event-weight-refresh.js';

const WRAP_ID = 'adjust-window-weight-wrap';
const PANEL_ID = 'adjust-window-weight-panel';

let sheet = null;
let escapeHandler = null;
let session = null;

const SHELL = {
  wrapId: WRAP_ID,
  panelId: PANEL_ID,
  zIndex: '240',
  onBackdropClick: () => closeAdjustWindowWeightSheet(),
};

export function weightRefreshContext(unitSystem) {
  return {
    unitSystem,
    events: getAll('events'),
    memberships: getAll('animalGroupMemberships'),
    animals: getAll('animals'),
    animalClasses: getAll('animalClasses'),
    animalWeightRecords: getAll('animalWeightRecords'),
    calvingRecords: getAll('animalCalvingRecords'),
    animalLactationPeriods: getAll('animalLactationPeriods'),
    groups: getAll('groups'),
    paddockWindows: getAll('eventPaddockWindows'),
    locations: getAll('locations'),
    groupWindows: getAll('eventGroupWindows'),
  };
}

/** Triangle is hidden from assistive tech; the direction word stays in the text. */
export function weightDeltaNode(label) {
  if (!label || label.direction === 'none' || label.direction === 'same') {
    return el('span', {}, [label?.text || '']);
  }
  return el('span', {}, [
    el('span', { 'aria-hidden': 'true' }, [`${label.triangle} `]),
    `${label.amount} (${label.word})`,
  ]);
}

function closeAdjustWindowWeightSheet() {
  if (escapeHandler) {
    document.removeEventListener('keydown', escapeHandler);
    escapeHandler = null;
  }
  if (sheet) sheet.close();
}

function bindEscape() {
  if (escapeHandler) document.removeEventListener('keydown', escapeHandler);
  escapeHandler = (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    closeAdjustWindowWeightSheet();
  };
  document.addEventListener('keydown', escapeHandler);
}

function proposedKg(preview, mode, inputValue, unitSystem) {
  if (mode === 'manual') return manualWeightToKg(inputValue, unitSystem);
  if (!preview || preview.status === 'no-weights') return null;
  return preview.recomputedAvgWeightKg;
}

function blockReason(preview, mode, kg, unitSystem) {
  if (mode === 'recompute' && preview.status === 'up-to-date') return 'uptodate';
  if (kg == null || !Number.isFinite(kg) || kg <= 0) return 'invalid';
  if (weightsMatchOnScreen(kg, preview.savedAvgWeightKg, unitSystem)) return 'uptodate';
  return null;
}

function reasonText(reason, mode) {
  if (reason === 'uptodate') return t('event.adjustWeights.upToDateNothing');
  if (reason === 'invalid' && mode === 'manual') return t('event.adjustWeights.enterWeight');
  return '';
}

/**
 * Open the Adjust weights sheet for one closed group window.
 * A second argument may carry unitSystem and onSaved. Nothing is written until Save.
 * An open window opens nothing and writes nothing.
 * @param {object} gw
 * @param {{ unitSystem?: string, onSaved?: () => void }} [opts]
 */
export function openAdjustWindowWeightSheet(gw, opts = {}) {
  if (!gw || gw.dateLeft == null) return;
  const unitSystem = opts.unitSystem || getUnitSystem();
  const fresh = getById('eventGroupWindows', gw.id) || gw;
  if (!fresh || fresh.dateLeft == null) return;
  const preview = previewClosedWindowWeight(fresh, weightRefreshContext(unitSystem));
  if (!preview) return;

  session = {
    windowId: preview.windowId,
    mode: preview.status === 'no-weights' ? 'manual' : 'recompute',
    preview,
    unitSystem,
    onSaved: opts.onSaved,
  };

  ensureSheetDOM(SHELL);
  if (!sheet) sheet = new Sheet(WRAP_ID);
  const panel = document.getElementById(PANEL_ID);
  if (!panel) return;
  clear(panel);
  panel.appendChild(el('div', { className: 'sheet-handle' }));
  panel.appendChild(el('h2', {
    style: { fontSize: '18px', fontWeight: '600', margin: '0 0 4px' },
  }, [t('event.adjustWeights.title')]));
  panel.appendChild(el('div', {
    style: { fontSize: '13px', color: 'var(--text2)', marginBottom: '12px' },
  }, [t('event.adjustWeights.subtitle', {
    group: preview.groupName,
    event: preview.eventLabel,
    joined: formatShortDate(preview.dateJoined),
    left: formatShortDate(preview.dateLeft),
  })]));

  const previewEl = el('div', {
    'data-testid': 'adjust-weight-preview',
    style: { display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '12px', fontSize: '14px' },
  });
  panel.appendChild(previewEl);

  const recomputeRadio = el('input', {
    type: 'radio',
    name: 'adjust-weight-mode',
    value: 'recompute',
    'data-testid': 'adjust-weight-mode-recompute',
  });
  const manualRadio = el('input', {
    type: 'radio',
    name: 'adjust-weight-mode',
    value: 'manual',
    'data-testid': 'adjust-weight-mode-manual',
  });
  const manualInput = el('input', {
    type: 'number',
    inputmode: 'decimal',
    min: '0',
    step: 'any',
    'data-testid': 'adjust-weight-manual-input',
    'aria-label': t('event.adjustWeights.manualLabel', { unit: shortUnit('weight', unitSystem) }),
  });
  manualInput.value = weightInputValue(preview.savedAvgWeightKg, unitSystem);

  const statusEl = el('div', {
    role: 'status',
    'aria-live': 'polite',
    'data-testid': 'adjust-weight-status',
    style: { minHeight: '1.2em', fontSize: '13px', margin: '8px 0' },
  });
  const saveBtn = el('button', {
    type: 'button',
    className: 'btn btn-green',
    'data-testid': 'adjust-weight-save',
  }, [t('event.adjustWeights.save')]);
  const cancelBtn = el('button', {
    type: 'button',
    className: 'btn btn-outline',
    'data-testid': 'adjust-weight-cancel',
    onClick: () => closeAdjustWindowWeightSheet(),
  }, [t('event.adjustWeights.cancel')]);

  function syncControls() {
    const noWeights = session.preview.status === 'no-weights';
    recomputeRadio.disabled = noWeights;
    if (noWeights && session.mode === 'recompute') session.mode = 'manual';
    recomputeRadio.checked = session.mode === 'recompute';
    manualRadio.checked = session.mode === 'manual';
    manualInput.disabled = session.mode !== 'manual';
    const kg = proposedKg(session.preview, session.mode, manualInput.value, session.unitSystem);
    const reason = blockReason(session.preview, session.mode, kg, session.unitSystem);
    saveBtn.disabled = reason != null;
    statusEl.textContent = reasonText(reason, session.mode);
    return kg;
  }

  function paintPreview() {
    const current = session.preview;
    const us = session.unitSystem;
    const kg = proposedKg(current, session.mode, manualInput.value, us);
    clear(previewEl);
    const block = (text) => el('div', {}, [text]);
    previewEl.appendChild(block(t('event.adjustWeights.savedAvg', {
      weight: formatMeasure(current.savedAvgWeightKg, 'weight', { unitSystem: us }),
    })));
    previewEl.appendChild(block(t('event.adjustWeights.headCount', { head: current.headCount })));
    if (current.status === 'no-weights') {
      previewEl.appendChild(block(t('event.adjustWeights.statusNoWeights')));
      previewEl.appendChild(block(t('event.adjustWeights.noWeightsHint', {
        date: formatShortDate(current.dateLeft),
      })));
    } else {
      previewEl.appendChild(block(t('event.adjustWeights.recomputed', {
        date: formatShortDate(current.dateLeft),
        weight: formatMeasure(current.recomputedAvgWeightKg, 'weight', { unitSystem: us }),
      })));
    }
    const weightLabel = weightDeltaLabel(kg, current.savedAvgWeightKg, us);
    previewEl.appendChild(el('div', {}, [
      t('event.adjustWeights.changeLead'),
      weightDeltaNode(weightLabel),
    ]));
    const savedDmi = current.savedDmiKgDay;
    const proposedDmi = kg != null && kg > 0
      ? closedWindowDmiKgDay(
        getById('eventGroupWindows', current.windowId),
        weightRefreshContext(us),
        kg,
      )
      : null;
    const dmiLabel = dmiDeltaLabel(proposedDmi, savedDmi, us);
    const savedDmiText = formatMeasure(savedDmi, 'weight', { unitSystem: us });
    const proposedDmiText = proposedDmi == null
      ? t('event.adjustWeights.dash')
      : formatMeasure(proposedDmi, 'weight', { unitSystem: us });
    previewEl.appendChild(el('div', {}, [
      t('event.adjustWeights.estDmiLead', { saved: savedDmiText, proposed: proposedDmiText }),
      weightDeltaNode(dmiLabel),
      ')',
    ]));
    if (current.membersWithoutWeight > 0 && current.status !== 'no-weights') {
      previewEl.appendChild(block(t('event.adjustWeights.membersWithout', {
        n: current.membersWithoutWeight,
        date: formatShortDate(current.dateLeft),
      })));
    }
    syncControls();
  }

  recomputeRadio.addEventListener('change', () => {
    if (recomputeRadio.disabled) return;
    session.mode = 'recompute';
    paintPreview();
  });
  manualRadio.addEventListener('change', () => {
    session.mode = 'manual';
    paintPreview();
  });
  manualInput.addEventListener('input', () => paintPreview());

  saveBtn.addEventListener('click', () => {
    const shown = session.preview;
    const us = session.unitSystem;
    const kg = proposedKg(shown, session.mode, manualInput.value, us);
    const reason = blockReason(shown, session.mode, kg, us);
    if (reason) {
      statusEl.textContent = reasonText(reason, session.mode);
      saveBtn.disabled = true;
      return;
    }
    const freshGw = getById('eventGroupWindows', shown.windowId);
    if (!freshGw || freshGw.dateLeft == null) {
      statusEl.textContent = t('event.adjustWeights.staleWindow');
      return;
    }
    const fresh = previewClosedWindowWeight(freshGw, weightRefreshContext(us));
    if (!fresh) {
      statusEl.textContent = t('event.adjustWeights.staleWindow');
      return;
    }
    const savedDiffers = fresh.savedAvgWeightKg !== shown.savedAvgWeightKg;
    const recomputeDiffers = session.mode === 'recompute'
      && fresh.recomputedAvgWeightKg !== shown.recomputedAvgWeightKg;
    if (savedDiffers || recomputeDiffers) {
      session.preview = fresh;
      paintPreview();
      statusEl.textContent = t('event.adjustWeights.stalePreview');
      return;
    }
    try {
      update(
        'eventGroupWindows',
        fresh.windowId,
        { avgWeightKg: kg },
        GroupWindowEntity.validate,
        GroupWindowEntity.toSupabaseShape,
        'event_group_windows',
      );
    } catch {
      statusEl.textContent = t('event.adjustWeights.saveFailed');
      return;
    }
    const oldText = formatMeasure(shown.savedAvgWeightKg, 'weight', { unitSystem: us });
    const newText = formatMeasure(kg, 'weight', { unitSystem: us });
    const group = shown.groupName;
    const onSaved = session.onSaved;
    closeAdjustWindowWeightSheet();
    if (typeof onSaved === 'function') onSaved();
    showToast(
      t('event.adjustWeights.savedToast', { group, old: oldText, new: newText }),
      'adjust-weight-saved-toast',
    );
  });

  panel.appendChild(el('div', { role: 'radiogroup', 'aria-label': t('event.adjustWeights.title') }, [
    el('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '6px' } }, [
      recomputeRadio,
      t('event.adjustWeights.modeRecompute'),
    ]),
    el('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '6px' } }, [
      manualRadio,
      t('event.adjustWeights.modeManual'),
    ]),
  ]));
  panel.appendChild(el('label', { style: { display: 'block', fontSize: '13px', marginBottom: '4px' } }, [
    t('event.adjustWeights.manualLabel', { unit: shortUnit('weight', unitSystem) }),
  ]));
  panel.appendChild(manualInput);
  panel.appendChild(statusEl);
  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: '8px' } }, [saveBtn, cancelBtn]));

  paintPreview();
  sheet.open();
  bindEscape();
}

/** Test helper: tear down the Adjust weights sheet. */
export function resetAdjustWindowWeightSheet() {
  closeAdjustWindowWeightSheet();
  sheet = null;
  session = null;
  const wrap = document.getElementById(WRAP_ID);
  if (wrap) wrap.remove();
  resetSheetScrollLock();
}
