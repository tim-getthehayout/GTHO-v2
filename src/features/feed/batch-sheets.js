/**
 * @file Feed screen — batch location choice and the Batch create / edit, Move
 * and Adjust sheets (CP-25). #486: moved verbatim out of feed/index.js
 * (behavior-preserving split).
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet } from '../../ui/sheet.js';
import { getAll, getById, add, update, runDurableWrite } from '../../data/store.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { logger } from '../../utils/logger.js';
import { convert, unitLabel } from '../../utils/units.js';
import * as BatchEntity from '../../entities/batch.js';
import { isBatchBudgetFlagReleased, isBatchSupplierReleased, isCertificationCaptureReleased, RELEASED_SCHEMA_VERSION } from '../../data/schema-release.js';
import {
  FORAGE_CROP_STAGES, batchHasAttestation, getOperationStandards, hasAnyStandard, hasStandard,
} from '../cert/certification-helpers.js';
import { enumSelect, readEnum, readText, readTriState, textInput, triStateSelect } from '../cert/certification-fields.js';
import * as BatchAdjustmentEntity from '../../entities/batch-adjustment.js';
import * as LocationEntity from '../../entities/location.js';
import * as HarvestEventEntity from '../../entities/harvest-event.js';
import * as HarvestEventFieldEntity from '../../entities/harvest-event-field.js';
import { isHarvestLand } from '../harvest/harvest-land.js';
import { openLocationMapPicker } from '../map/picker.js';
import {
  balancesFor,
  positiveBalances,
  locationName,
  commitBatchMove,
  batchMoveExecutionKey,
  commitInitialPlacement,
  batchPlaceExecutionKey,
  planInitialPlacement,
  applyRemainingDelta,
  batchAdjustExecutionKey,
  writeInitialPlacementCommit,
} from './batch-balances.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { normalizeFeedUnit, FEED_UNIT_LABEL_KEYS, feedUnitLabel, feedQuantityLabel } from '../../utils/feed-units.js';
import { feedUnitSelect } from './feed-unit-picker.js';

export const ADJUST_REASONS = [
  ['reconcile', 'feed.adjustReasonReconcile'],
  ['waste', 'feed.adjustReasonWaste'],
  ['sold', 'feed.adjustReasonSold'],
  ['other', 'feed.adjustReasonOther'],
];

// ---------------------------------------------------------------------------
// Location choice, details, and moves
// ---------------------------------------------------------------------------

function revealBatchPrimaryAction(fromEl) {
  const panel = fromEl.closest?.('.sheet-panel');
  if (!panel) return;
  const primary = panel.querySelector(
    '[data-testid="batch-sheet-save"], [data-testid="batch-move-save"], [data-testid="batch-detail-set-location-save"]',
  );
  if (primary && typeof primary.scrollIntoView === 'function') {
    primary.scrollIntoView({ block: 'nearest' });
  }
}

export function mountLocationChoice(container, operationId, selection) {
  clear(container);
  const mode = container.dataset.batchLocationMode === 'pasture' ? 'pasture' : 'storage';
  container.dataset.batchLocationMode = mode;

  const modeButton = (value, label, testId) => el('button', {
    type: 'button',
    className: mode === value ? 'fp active' : 'fp',
    'data-testid': testId,
    'data-active': mode === value ? 'true' : 'false',
    onClick: () => {
      container.dataset.batchLocationMode = value;
      mountLocationChoice(container, operationId, selection);
    },
  }, [label]);

  container.appendChild(el('div', {
    'data-testid': 'batch-location-mode',
    style: { display: 'flex', gap: '8px', marginBottom: '8px' },
  }, [
    modeButton('storage', t('feed.locationModeStorage'), 'batch-location-mode-storage'),
    modeButton('pasture', t('feed.locationModePasture'), 'batch-location-mode-pasture'),
  ]));

  if (mode === 'storage') {
    const nameInput = el('input', {
      type: 'text',
      className: 'auth-input',
      'data-testid': 'batch-storage-name',
      placeholder: t('feed.storageName'),
      style: { marginBottom: '8px' },
    });
    const addStatus = el('div', { className: 'auth-error', 'data-testid': 'batch-storage-status' });
    container.appendChild(el('div', { 'data-testid': 'batch-add-storage' }, [
      nameInput,
      el('button', {
        type: 'button',
        className: 'btn btn-outline btn-sm',
        'data-testid': 'batch-storage-save',
        style: { marginBottom: '8px' },
        onClick: () => {
          clear(addStatus);
          const name = nameInput.value.trim();
          if (!name) {
            addStatus.appendChild(el('span', {}, [t('feed.storageNameRequired')]));
            return;
          }
          const farmId = getAll('farms')[0]?.id || null;
          const record = LocationEntity.create({
            operationId,
            farmId,
            name,
            type: 'storage',
          });
          add('locations', record, LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
          selection.locationId = record.id;
          container.dataset.batchLocationMode = 'storage';
          mountLocationChoice(container, operationId, selection);
          revealBatchPrimaryAction(container);
        },
      }, [t('feed.addStorageLocation')]),
      addStatus,
    ]));
  } else {
    container.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      'data-testid': 'batch-location-map',
      style: { marginBottom: '8px' },
      onClick: () => {
        openLocationMapPicker({
          selectedId: selection.locationId,
          title: t('event.locationPicker.pickOnMap'),
          filter: (loc) => !loc.archived && loc.type === 'land' && loc.landUse === 'pasture',
          onSelect: (id) => {
            const loc = getById('locations', id);
            if (!loc || loc.archived || loc.type !== 'land' || loc.landUse !== 'pasture') return;
            selection.locationId = id;
            container.dataset.batchLocationMode = 'pasture';
            mountLocationChoice(container, operationId, selection);
            revealBatchPrimaryAction(container);
          },
        });
      },
    }, [t('event.locationPicker.pickOnMap')]));
  }

  const locations = getAll('locations').filter(loc => {
    if (loc.archived) return false;
    if (mode === 'storage') return loc.type === 'storage';
    return loc.type === 'land' && loc.landUse === 'pasture';
  }).sort((a, b) => (a.name || '').localeCompare(b.name || ''));

  const list = el('div', {
    'data-testid': 'batch-location-picker',
    style: { maxHeight: '240px', overflow: 'auto' },
  });
  function chooseLocation(id) {
    selection.locationId = id;
    mountLocationChoice(container, operationId, selection);
    revealBatchPrimaryAction(container);
  }
  for (const loc of locations) {
    const selected = selection.locationId === loc.id;
    list.appendChild(el('div', {
      className: selected ? 'loc-picker-item selected' : 'loc-picker-item',
      role: 'button',
      tabIndex: 0,
      'data-testid': `batch-location-item-${loc.id}`,
      'data-selected': selected ? 'true' : 'false',
      onClick: () => chooseLocation(loc.id),
      onKeydown: (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        chooseLocation(loc.id);
      },
    }, [loc.name]));
  }
  container.appendChild(list);
}

/** #594 / OI-0290: sheet error code (from planBatchMove) to message key. */
const MOVE_ERROR_KEYS = {
  same: 'feed.moveSameLocation',
  tooMuch: 'feed.moveTooMuch',
  quantity: 'feed.moveQuantityRequired',
  nothing: 'feed.moveNothingToMove',
  location: 'feed.locationRequired',
  rest: 'feed.locationRequired',
};

/** #604 / PR #606: coded first-placement errors never render as `batch-move-<code>`. */
const PLACE_ERROR_KEYS = {
  location: 'feed.locationRequired',
  rest: 'feed.locationRequired',
  quantity: 'error.generic',
  placed: 'error.generic',
  missing: 'error.generic',
  nothing: 'error.generic',
};

function messageForBatchWriteError(err) {
  return t(PLACE_ERROR_KEYS[err?.code] || 'error.generic');
}

/**
 * Move sheet: Move all / Move part (#594 / OI-0290). The whole save is one
 * durable write (commitBatchMove). Opens from the listing card and from Details.
 */
/**
 * @param {object} [opts]
 * @param {string} [opts.fromLocationId] - preselect From (a By location row's place).
 */
export function openBatchMoveSheet(batchArg, operationId, { fromLocationId: preselectedFrom = null } = {}) {
  if (!batchMoveSheet) batchMoveSheet = new Sheet('batch-move-sheet-wrap');
  const panel = document.getElementById('batch-move-sheet-panel');
  if (!panel) return;
  clear(panel);

  const batch = getById('batches', batchArg.id) || batchArg;
  const holdings = positiveBalances(batch.id);
  const unplaced = balancesFor(batch.id).length === 0;
  const nothingToMove = unplaced ? !(Number(batch.remaining) > 0) : holdings.length === 0;
  const unit = batch.unit || '';
  const inputs = {};
  const toSelection = { locationId: null };
  const restSelection = { locationId: null };
  const state = { mode: 'all' };
  // One key per sheet open: a repeat tap on a saved move replays the receipt.
  const executionKey = batchMoveExecutionKey(operationId);

  panel.appendChild(el('h2', { className: 'wizard-step-title' }, [t('feed.moveBatch')]));

  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'batch-move-status' });

  if (nothingToMove) {
    panel.appendChild(el('p', { className: 'form-hint', 'data-testid': 'batch-move-nothing' }, [t('feed.moveNothingToMove')]));
    panel.appendChild(el('div', { className: 'btn-row sheet-actions-sticky' }, [
      el('button', { className: 'btn btn-green', 'data-testid': 'batch-move-save', disabled: true }, [t('action.save')]),
      el('button', { className: 'btn btn-outline', onClick: () => batchMoveSheet.close() }, [t('action.cancel')]),
    ]));
    batchMoveSheet.open();
    return;
  }

  // Move all / Move part (default Move all).
  const quantityWrap = el('div', { 'data-testid': 'batch-move-quantity-wrap', style: { display: 'none' } });
  const restWrap = el('div', { 'data-testid': 'batch-move-rest-wrap', style: { display: 'none' } });
  const modeButton = (value, label, testId) => el('button', {
    type: 'button',
    className: 'fp',
    'data-testid': testId,
    'data-active': 'false',
    onClick: () => {
      state.mode = value;
      syncMode();
    },
  }, [label]);
  const allButton = modeButton('all', t('feed.moveAll'), 'batch-move-mode-all');
  const partButton = modeButton('part', t('feed.movePart'), 'batch-move-mode-part');
  function syncMode() {
    const part = state.mode === 'part';
    for (const [button, active] of [[allButton, !part], [partButton, part]]) {
      button.className = active ? 'fp active' : 'fp';
      button.setAttribute('data-active', active ? 'true' : 'false');
    }
    quantityWrap.style.display = part ? '' : 'none';
    restWrap.style.display = part && unplaced ? '' : 'none';
    clear(statusEl);
  }
  panel.appendChild(el('div', {
    'data-testid': 'batch-move-mode',
    style: { display: 'flex', gap: '8px', marginBottom: '8px' },
  }, [allButton, partButton]));

  // From: fixed for one holding, a choice for several, "No location" when never placed.
  panel.appendChild(el('label', { className: 'form-label' }, [t('feed.moveFrom')]));
  const holdingLabel = row => `${locationName(row.locationId) || '?'} (${unit ? feedQuantityLabel(row.quantity, unit) : row.quantity})`;
  if (unplaced) {
    panel.appendChild(el('div', { className: 'batch-card-detail', 'data-testid': 'batch-move-from-fixed' }, [
      `${t('feed.noLocation')} (${unit ? feedQuantityLabel(batch.remaining, unit) : batch.remaining})`,
    ]));
  } else if (holdings.length === 1) {
    panel.appendChild(el('div', { className: 'batch-card-detail', 'data-testid': 'batch-move-from-fixed' }, [
      holdingLabel(holdings[0]),
    ]));
  } else {
    inputs.fromLocationId = el('select', {
      className: 'auth-select',
      'data-testid': 'batch-move-from',
    }, holdings.map(row => el('option', { value: row.locationId }, [holdingLabel(row)])));
    if (preselectedFrom && holdings.some(row => row.locationId === preselectedFrom)) inputs.fromLocationId.value = preselectedFrom;
    panel.appendChild(inputs.fromLocationId);
  }
  const fromLocationId = () => (unplaced ? null : (inputs.fromLocationId?.value || holdings[0]?.locationId || null));

  // Quantity: Move part only. Blank, fractions allowed, in the batch's own unit.
  quantityWrap.appendChild(el('label', { className: 'form-label' }, [
    unit ? `${t('feed.moveQuantity')} (${feedUnitLabel(unit, null, { form: 'singular' })})` : t('feed.moveQuantity'),
  ]));
  inputs.quantity = el('input', {
    type: 'number',
    className: 'auth-input settings-input',
    'data-testid': 'batch-move-quantity',
    step: 'any',
    min: '0',
    inputmode: 'decimal',
    value: '',
  });
  quantityWrap.appendChild(inputs.quantity);
  panel.appendChild(quantityWrap);

  panel.appendChild(el('label', { className: 'form-label' }, [t('feed.moveTo')]));
  const toMount = el('div', { 'data-testid': 'batch-move-to' });
  panel.appendChild(toMount);
  mountLocationChoice(toMount, operationId, toSelection);

  // Never-placed batch + Move part: where does the rest sit? Only built for a
  // never-placed batch, and after To so the To picker stays the first one.
  if (unplaced) {
    restWrap.appendChild(el('label', { className: 'form-label' }, [t('feed.moveRest')]));
    const restMount = el('div', { 'data-testid': 'batch-move-rest' });
    restWrap.appendChild(restMount);
    mountLocationChoice(restMount, operationId, restSelection);
    panel.appendChild(restWrap);
  }

  panel.appendChild(el('label', { className: 'form-label' }, [t('feed.moveDate')]));
  inputs.movedAt = el('input', {
    type: 'date',
    className: 'auth-input',
    'data-testid': 'batch-move-date',
    value: getLocalTodayStr(),
  });
  panel.appendChild(inputs.movedAt);

  panel.appendChild(el('label', { className: 'form-label' }, [t('feed.moveNotes')]));
  inputs.notes = el('textarea', {
    className: 'auth-input',
    'data-testid': 'batch-move-notes',
    style: { minHeight: '50px', resize: 'vertical' },
  });
  panel.appendChild(inputs.notes);

  panel.appendChild(statusEl);

  panel.appendChild(el('div', { className: 'btn-row sheet-actions-sticky' }, [
    el('button', {
      className: 'btn btn-green',
      'data-testid': 'batch-move-save',
      onClick: () => {
        clear(statusEl);
        const raw = inputs.quantity.value.trim();
        try {
          commitBatchMove({
            operationId,
            batchId: batch.id,
            mode: state.mode,
            fromLocationId: fromLocationId(),
            toLocationId: toSelection.locationId,
            restLocationId: restSelection.locationId,
            quantity: raw === '' ? NaN : Number(raw),
            movedAt: inputs.movedAt.value || getLocalTodayStr(),
            notes: inputs.notes.value.trim() || null,
          }, executionKey);
        } catch (error) {
          // Validation failures carry a code; anything else is a failed write.
          // Either way nothing was saved (the durable write rolled back).
          const key = MOVE_ERROR_KEYS[error?.code] || 'error.generic';
          if (!MOVE_ERROR_KEYS[error?.code]) logger.warn('feed', 'Batch move not saved', { error: error?.message });
          statusEl.appendChild(el('span', {}, [t(key)]));
          return;
        }
        batchMoveSheet.close();
      },
    }, [t('action.save')]),
    el('button', {
      className: 'btn btn-outline',
      onClick: () => batchMoveSheet.close(),
    }, [t('action.cancel')]),
  ]));

  syncMode();
  batchMoveSheet.open();
}

// ---------------------------------------------------------------------------
// Batch sheet (create / edit)
// ---------------------------------------------------------------------------

/** Distinct trimmed supplier names already on batches, sorted without regard to case. */
function supplierNameChoices() {
  const names = new Set();
  for (const row of getAll('batches') || []) {
    if (typeof row?.supplier !== 'string') continue;
    const name = row.supplier.trim();
    if (name) names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

/** #486: this module is the single owner of the batch, move and adjust Sheet instances. */
let batchSheet = null;
let batchMoveSheet = null;

/** Close the create / edit batch sheet if it was ever opened (Feed screen backdrop). */
export function closeBatchSheet() {
  if (batchSheet) batchSheet.close();
}

/** Close the batch move sheet if it was ever opened (Feed screen backdrop). */
export function closeBatchMoveSheet() {
  if (batchMoveSheet) batchMoveSheet.close();
}

const STAGE_LABEL_KEYS = {
  vegetative: 'cert.stageVegetative',
  boot: 'cert.stageBoot',
  late_boot: 'cert.stageLateBoot',
  headed_pre_dough: 'cert.stageHeaded',
  dough_or_later: 'cert.stageDough',
  mature: 'cert.stageMature',
  not_applicable: 'cert.stageNotApplicable',
  unknown: 'cert.stageUnknown',
};

function appendBatchCertSection(panel, existingBatch, inputs, operationId) {
  if (!isCertificationCaptureReleased()) return null;
  const operation = getAll('operations').find((row) => row.id === operationId);
  const standards = getOperationStandards(operation);
  if (!hasAnyStandard(standards) && !batchHasAttestation(existingBatch)) return null;
  const showOrganic = hasStandard(standards, 'nop') || hasStandard(standards, 'opt')
    || existingBatch?.organicCertified != null
    || (typeof existingBatch?.organicCertificateRef === 'string' && existingBatch.organicCertificateRef.trim() !== '');
  const subtitle = el('p', { className: 'form-hint', 'data-testid': 'batch-cert-subtitle' }, [t('cert.batchSubtitle')]);
  const section = el('div', { 'data-testid': 'batch-cert-section' }, [
    el('h3', { className: 'settings-section-title' }, [t('cert.batchSection')]),
    subtitle,
  ]);
  const addField = (label, control) => {
    section.appendChild(el('label', { className: 'form-label' }, [label]));
    section.appendChild(control);
  };
  inputs.forageCropStage = enumSelect({
    testId: 'batch-crop-stage',
    value: existingBatch?.forageCropStage || '',
    blankLabel: t('cert.notRecorded'),
    options: Object.keys(FORAGE_CROP_STAGES).map((code) => [code, t(STAGE_LABEL_KEYS[code])]),
  });
  addField(t('cert.cropStage'), inputs.forageCropStage);
  inputs.grainFreeAttested = triStateSelect({
    testId: 'batch-grain-free',
    value: existingBatch?.grainFreeAttested,
  });
  addField(t('cert.grainFree'), inputs.grainFreeAttested);
  if (showOrganic) {
    inputs.organicCertified = triStateSelect({
      testId: 'batch-organic-certified',
      value: existingBatch?.organicCertified,
    });
    addField(t('cert.organicCertified'), inputs.organicCertified);
    inputs.organicCertificateRef = textInput({
      testId: 'batch-organic-cert-ref',
      value: existingBatch?.organicCertificateRef || '',
      maxLength: 120,
      placeholder: t('cert.organicCertPlaceholder'),
    });
    addField(t('cert.organicCertRef'), inputs.organicCertificateRef);
  }
  inputs.supplierAttestationRef = textInput({
    testId: 'batch-supplier-attestation-ref',
    value: existingBatch?.supplierAttestationRef || '',
    maxLength: 120,
    placeholder: t('cert.supplierRefPlaceholder'),
  });
  addField(t('cert.supplierRef'), inputs.supplierAttestationRef);
  panel.appendChild(section);
  return { subtitle };
}

export function openBatchSheet(existingBatch, operationId) {
  if (!batchSheet) {
    batchSheet = new Sheet('batch-sheet-wrap');
  }

  const panel = document.getElementById('batch-sheet-panel');
  if (!panel) return;
  clear(panel);

  const isEdit = !!existingBatch;
  const unitSys = getUnitSystem();
  const feedTypes = getAll('feedTypes').filter(ft => !ft.archived);
  const inputs = {};

  panel.appendChild(el('h2', { className: 'wizard-step-title' }, [
    isEdit ? t('feed.editBatch') : t('feed.createBatch'),
  ]));

  // Feed type
  panel.appendChild(el('label', { className: 'form-label' }, [t('feed.batchFeedType')]));
  inputs.feedTypeId = el('select', {
    className: 'auth-select', 'data-testid': 'batch-sheet-feed-type',
  }, feedTypes.map(ft => el('option', { value: ft.id }, [ft.name])));
  if (existingBatch?.feedTypeId) inputs.feedTypeId.value = existingBatch.feedTypeId;
  panel.appendChild(inputs.feedTypeId);

  // Name
  panel.appendChild(el('label', { className: 'form-label' }, [t('feed.batchName')]));
  inputs.name = el('input', {
    type: 'text', className: 'auth-input', value: existingBatch?.name || '',
    'data-testid': 'batch-sheet-name',
  });
  panel.appendChild(inputs.name);

  // Batch number
  panel.appendChild(el('label', { className: 'form-label' }, [t('feed.batchNumber')]));
  inputs.batchNumber = el('input', {
    type: 'text', className: 'auth-input', value: existingBatch?.batchNumber || '',
    'data-testid': 'batch-sheet-number',
  });
  panel.appendChild(inputs.batchNumber);

  // Source
  panel.appendChild(el('label', { className: 'form-label' }, [t('feed.batchSource')]));
  inputs.source = el('select', {
    className: 'auth-select', 'data-testid': 'batch-sheet-source',
  }, [
    el('option', { value: 'purchase' }, [t('feed.batchSourcePurchase')]),
    el('option', { value: 'harvest' }, [t('feed.batchSourceHarvest')]),
    el('option', { value: 'opening' }, [t('feed.batchSourceOpening')]),
    el('option', { value: 'transfer' }, [t('feed.batchSourceTransfer')]),
  ]);
  if (existingBatch?.source) inputs.source.value = existingBatch.source;
  panel.appendChild(inputs.source);

  // 075 is held: Supplier is shown on add and edit, for every source, only once schema 75 is released.
  if (isBatchSupplierReleased()) {
    panel.appendChild(el('label', { className: 'form-label' }, [
      t('feed.batchSupplier'),
      el('span', { className: 'form-hint' }, [` (${t('feed.batchSupplierHint')})`]),
    ]));
    inputs.supplier = el('input', {
      type: 'text',
      className: 'auth-input',
      'data-testid': 'batch-sheet-supplier',
      maxlength: '120',
      autocomplete: 'off',
      list: 'batch-sheet-supplier-list',
      value: existingBatch?.supplier || '',
    });
    panel.appendChild(inputs.supplier);
    panel.appendChild(el('datalist', { id: 'batch-sheet-supplier-list' },
      supplierNameChoices().map((name) => el('option', { value: name })),
    ));
  }

  const certFields = appendBatchCertSection(panel, existingBatch, inputs, operationId);
  if (certFields) {
    const syncCertSubtitle = () => {
      certFields.subtitle.style.display = inputs.source.value === 'purchase' ? '' : 'none';
    };
    inputs.source.addEventListener('change', syncCertSubtitle);
    syncCertSubtitle();
  }

  // OI-0344a H4 / H5: a Harvest batch names the field it came from. The link lives in
  // harvest_event_fields (batch_id → location_id); once set it can be moved to another field, never cleared.
  const linkedFieldRows = existingBatch ? getAll('harvestEventFields').filter(f => f.batchId === existingBatch.id) : [];
  const linkedLocationId = linkedFieldRows[0]?.locationId ?? null;
  const harvestLand = getAll('locations').filter(l => isHarvestLand(l) || l.id === linkedLocationId);
  inputs.sourceField = el('select', { className: 'auth-select', 'data-testid': 'batch-sheet-source-field' }, [
    ...(linkedLocationId ? [] : [el('option', { value: '' }, [t('feed.batchSourceFieldPick')])]),
    ...harvestLand.map(l => el('option', { value: l.id }, [`${l.name}${l.fieldCode ? ` [${l.fieldCode}]` : ''}`])),
  ]);
  if (linkedLocationId) inputs.sourceField.value = linkedLocationId;
  const sourceFieldWrap = el('div', { 'data-testid': 'batch-sheet-source-field-wrap' }, [
    el('label', { className: 'form-label' }, [t('feed.batchSourceField')]),
    inputs.sourceField,
  ]);
  panel.appendChild(sourceFieldWrap);

  // Quantity
  panel.appendChild(el('label', { className: 'form-label' }, [t('feed.batchQuantity')]));
  inputs.quantity = el('input', {
    type: 'number', className: 'auth-input settings-input', value: existingBatch?.quantity ?? '',
    'data-testid': 'batch-sheet-quantity',
  });
  panel.appendChild(inputs.quantity);

  // Unit
  panel.appendChild(el('label', { className: 'form-label' }, [t('feed.batchUnit')]));
  const typeUnit = () => normalizeFeedUnit(getById('feedTypes', inputs.feedTypeId.value)?.unit);
  inputs.unit = feedUnitSelect({
    className: 'auth-select', 'data-testid': 'batch-sheet-unit',
  }, existingBatch ? existingBatch.unit : typeUnit(), { requireChoice: true });
  let acceptedUnit = inputs.unit.value;
  // Moving away from the feed type's unit needs confirmation; declining restores it.
  inputs.unit.addEventListener('change', () => {
    const expected = typeUnit();
    if (expected && inputs.unit.value && inputs.unit.value !== expected
      && !window.confirm(t('feed.unitMismatchConfirm', { unit: t(FEED_UNIT_LABEL_KEYS[expected]) }))) {
      inputs.unit.value = acceptedUnit;
      return;
    }
    acceptedUnit = inputs.unit.value;
  });
  // A new batch follows its feed type's unit; an existing batch's unit is never changed silently.
  if (!existingBatch) {
    inputs.feedTypeId.addEventListener('change', () => {
      const expected = typeUnit();
      if (expected) { inputs.unit.value = expected; acceptedUnit = expected; }
    });
  }
  panel.appendChild(inputs.unit);

  // Weight per unit
  const wLabel = `${t('feed.batchWeightPerUnit')} (${unitLabel('weight', unitSys)})`;
  const wVal = existingBatch?.weightPerUnitKg != null && unitSys === 'imperial'
    ? convert(existingBatch.weightPerUnitKg, 'weight', 'toImperial').toFixed(0)
    : (existingBatch?.weightPerUnitKg ?? '');
  panel.appendChild(el('label', { className: 'form-label' }, [wLabel]));
  inputs.weightPerUnitKg = el('input', {
    type: 'number', className: 'auth-input settings-input', value: wVal,
    'data-testid': 'batch-sheet-weight',
  });
  panel.appendChild(inputs.weightPerUnitKg);

  // DM %
  panel.appendChild(el('label', { className: 'form-label' }, [t('feed.batchDmPct')]));
  inputs.dmPct = el('input', {
    type: 'number', className: 'auth-input settings-input', value: existingBatch?.dmPct ?? '',
    'data-testid': 'batch-sheet-dm-pct',
  });
  panel.appendChild(inputs.dmPct);

  // Cost per unit
  panel.appendChild(el('label', { className: 'form-label' }, [t('feed.batchCostPerUnit')]));
  inputs.costPerUnit = el('input', {
    type: 'number', className: 'auth-input settings-input', value: existingBatch?.costPerUnit ?? '',
    'data-testid': 'batch-sheet-cost',
  });
  panel.appendChild(inputs.costPerUnit);

  // Purchase date (reads "Harvest date" and is required when Source is Harvest, OI-0344a H4)
  const purchaseDateLabel = el('label', { className: 'form-label', 'data-testid': 'batch-sheet-purchase-date-label' }, [t('feed.batchPurchaseDate')]);
  panel.appendChild(purchaseDateLabel);
  inputs.purchaseDate = el('input', {
    type: 'date', className: 'auth-input', value: existingBatch?.purchaseDate || '',
    'data-testid': 'batch-sheet-purchase-date',
  });
  panel.appendChild(inputs.purchaseDate);
  const syncHarvestSource = () => {
    const harvest = inputs.source.value === 'harvest';
    sourceFieldWrap.style.display = harvest ? '' : 'none';
    purchaseDateLabel.textContent = harvest ? t('feed.batchHarvestDate') : t('feed.batchPurchaseDate');
  };
  inputs.source.addEventListener('change', syncHarvestSource);
  syncHarvestSource();

  // #377 Bf1: leave this batch out of the stored-feed budget and forecast. Shown once 055 is released.
  if (isBatchBudgetFlagReleased(RELEASED_SCHEMA_VERSION)) {
    inputs.includeInBudget = el('input', {
      type: 'checkbox', checked: existingBatch ? existingBatch.includeInBudget !== false : true,
      'data-testid': 'batch-sheet-include-in-budget',
    });
    panel.appendChild(el('label', { className: 'form-label' }, [inputs.includeInBudget, ` ${t('feed.batchIncludeInBudget')}`]));
    panel.appendChild(el('div', { className: 'form-hint', 'data-testid': 'batch-sheet-include-in-budget-hint' }, [t('feed.batchIncludeInBudgetHint')]));
  }

  // Notes
  panel.appendChild(el('label', { className: 'form-label' }, [t('feed.batchNotes')]));
  inputs.notes = el('textarea', {
    className: 'auth-input', value: existingBatch?.notes || '',
    'data-testid': 'batch-sheet-notes',
    style: { minHeight: '50px', resize: 'vertical' },
  });
  panel.appendChild(inputs.notes);

  const locationSelection = { locationId: null };
  // #604: one key per sheet open so a repeat first-placement save replays.
  const placeKey = batchPlaceExecutionKey(operationId);
  const saveState = { done: false };
  const harvestCtx = { linkedFieldRows, executionKey: JSON.stringify([operationId, 'batch-harvest', crypto.randomUUID(), 1]) };
  const needsLocation = !existingBatch || balancesFor(existingBatch.id).length === 0;
  if (needsLocation) {
    panel.appendChild(el('label', { className: 'form-label' }, [t('feed.location')]));
    const locationMount = el('div', { 'data-testid': 'batch-sheet-location' });
    panel.appendChild(locationMount);
    mountLocationChoice(locationMount, operationId, locationSelection);
  }

  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'batch-sheet-status' });
  panel.appendChild(statusEl);

  panel.appendChild(el('div', { className: 'btn-row sheet-actions-sticky' }, [
    el('button', {
      className: 'btn btn-green',
      'data-testid': 'batch-sheet-save',
      onClick: () => saveBatch(existingBatch, inputs, operationId, unitSys, statusEl, locationSelection, placeKey, saveState, harvestCtx),
    }, [t('action.save')]),
    el('button', {
      className: 'btn btn-outline',
      'data-testid': 'batch-sheet-cancel',
      onClick: () => batchSheet.close(),
    }, [t('action.cancel')]),
  ]));

  batchSheet.open();
}

function saveBatch(existingBatch, inputs, operationId, unitSys, statusEl, locationSelection, placeKey, saveState, harvestCtx = null) {
  clear(statusEl);
  statusEl.className = 'auth-error';
  // A successful Save closes the sheet; a second click must not create another batch.
  if (saveState?.done) return;

  const parseNum = (input) => {
    const v = input.value;
    return v === '' ? null : parseFloat(v);
  };

  let weightPerUnitKg = parseNum(inputs.weightPerUnitKg);
  if (weightPerUnitKg != null && unitSys === 'imperial') {
    weightPerUnitKg = convert(weightPerUnitKg, 'weight', 'toMetric');
  }

  const quantity = parseNum(inputs.quantity) ?? 0;
  const unit = normalizeFeedUnit(inputs.unit.value);
  if (!unit) {
    statusEl.appendChild(el('span', {}, [t('feed.unitInvalid')]));
    return;
  }
  if (!existingBatch && !locationSelection?.locationId) {
    statusEl.appendChild(el('span', {}, [t('feed.locationRequired')]));
    return;
  }

  // OI-0344a H4 / H5 / H6: a Harvest batch must name its source field and harvest date; a linked batch
  // keeps Source Harvest. Enforced here (not by a column constraint).
  const linkedRows = harvestCtx?.linkedFieldRows ?? [];
  const isHarvest = inputs.source.value === 'harvest';
  if (linkedRows.length && !isHarvest) {
    statusEl.appendChild(el('span', {}, [t('feed.harvestSourceLocked')]));
    return;
  }
  let harvestPlan = null;
  if (isHarvest && harvestCtx) {
    const fieldId = inputs.sourceField?.value || '';
    const fieldLoc = fieldId ? getById('locations', fieldId) : null;
    if (!fieldLoc || fieldLoc.type !== 'land' || fieldLoc.operationId !== operationId) {
      statusEl.appendChild(el('span', {}, [t('feed.harvestFieldRequired')]));
      return;
    }
    if (!inputs.purchaseDate.value) {
      statusEl.appendChild(el('span', {}, [t('feed.harvestDateRequired')]));
      return;
    }
    if (linkedRows.length) {
      harvestPlan = { mode: 'move', locationId: fieldId };
    } else {
      if (!(quantity > 0)) {
        statusEl.appendChild(el('span', {}, [t('feed.harvestQuantityRequired')]));
        return;
      }
      harvestPlan = { mode: 'create', locationId: fieldId, date: inputs.purchaseDate.value };
    }
  }

  const data = {
    operationId,
    feedTypeId: inputs.feedTypeId.value || null,
    name: inputs.name.value.trim(),
    batchNumber: inputs.batchNumber.value.trim() || null,
    source: inputs.source.value,
    quantity,
    remaining: existingBatch ? existingBatch.remaining : quantity,
    unit,
    weightPerUnitKg,
    dmPct: parseNum(inputs.dmPct),
    costPerUnit: parseNum(inputs.costPerUnit),
    purchaseDate: inputs.purchaseDate.value || null,
    notes: inputs.notes.value.trim() || null,
  };
  // 075 is held: the saved data has no supplier key until schema 75 is released.
  if (isBatchSupplierReleased() && inputs.supplier) {
    const supplierText = inputs.supplier.value.trim();
    if (supplierText.length > 120) {
      statusEl.appendChild(el('span', {}, [t('feed.batchSupplierTooLong')]));
      return;
    }
    data.supplier = supplierText || null;
  }
  if (inputs.forageCropStage) data.forageCropStage = readEnum(inputs.forageCropStage);
  if (inputs.grainFreeAttested) data.grainFreeAttested = readTriState(inputs.grainFreeAttested);
  if (inputs.organicCertified) data.organicCertified = readTriState(inputs.organicCertified);
  if (inputs.organicCertificateRef) data.organicCertificateRef = readText(inputs.organicCertificateRef);
  if (inputs.supplierAttestationRef) data.supplierAttestationRef = readText(inputs.supplierAttestationRef);
  // #377 Bf1: only written once 055 is released (the form hides the box until then).
  if (inputs.includeInBudget) data.includeInBudget = inputs.includeInBudget.checked;

  // #604 / PR #606: a zero or blank quantity (or a 0 remaining on edit) saves
  // the batch unplaced and skips placement, with no error. Validate first so
  // a rejected placement cannot leave an orphan or show a raw code.
  const placeQuantity = existingBatch ? Number(existingBatch.remaining) : quantity;
  const shouldPlace = placeQuantity > 0
    && Boolean(locationSelection?.locationId)
    && (!existingBatch || balancesFor(existingBatch.id).length === 0);

  if (shouldPlace) {
    let blocked = null;
    if (existingBatch) {
      blocked = planInitialPlacement({
        operationId,
        batchId: existingBatch.id,
        locationId: locationSelection.locationId,
        quantity: placeQuantity,
      }).error || null;
    } else {
      const loc = getById('locations', locationSelection.locationId);
      if (!loc || loc.operationId !== operationId) blocked = 'location';
    }
    if (blocked) {
      statusEl.appendChild(el('span', {}, [t(PLACE_ERROR_KEYS[blocked] || 'error.generic')]));
      return;
    }
  }

  const preview = existingBatch ? { ...existingBatch, ...data } : BatchEntity.create(data);
  const precheck = BatchEntity.validate(preview);
  if (!precheck.valid) {
    logger.warn('feed', 'Batch not saved', { error: (precheck.errors || []).join(', ') });
    statusEl.appendChild(el('span', {}, [t('error.generic')]));
    return;
  }

  if (harvestPlan) {
    try {
      saveHarvestBatch({ existingBatch, data, operationId, harvestPlan, harvestCtx, shouldPlace, placeQuantity, locationSelection });
      if (saveState) saveState.done = true;
      batchSheet.close();
    } catch (err) {
      logger.warn('feed', 'Batch not saved', { error: err?.message, code: err?.code });
      statusEl.appendChild(el('span', {}, [messageForBatchWriteError(err)]));
    }
    return;
  }

  try {
    let batchId = existingBatch?.id;
    if (existingBatch) {
      update('batches', existingBatch.id, data, BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
    } else {
      const record = BatchEntity.create(data);
      add('batches', record, BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
      batchId = record.id;
    }
    if (shouldPlace) {
      commitInitialPlacement({
        operationId,
        batchId,
        locationId: locationSelection.locationId,
        quantity: placeQuantity,
        movedAt: data.purchaseDate || getLocalTodayStr(),
      }, placeKey);
    }
    if (saveState) saveState.done = true;
    batchSheet.close();
  } catch (err) {
    logger.warn('feed', 'Batch not saved', { error: err?.message, code: err?.code });
    statusEl.appendChild(el('span', {}, [messageForBatchWriteError(err)]));
  }
}

/**
 * OI-0344a H4 / H5: one durable write for a Harvest batch: the batch (with its first storage / pasture
 * placement, as the plain save does) plus either a new harvest_events + harvest_event_fields link
 * (mode 'create') or the linked rows moved to another field (mode 'move'; nothing else on the harvest
 * row changes, so a later quantity edit never rewrites what was harvested).
 */
function saveHarvestBatch({ existingBatch, data, operationId, harvestPlan, harvestCtx, shouldPlace, placeQuantity, locationSelection }) {
  runDurableWrite(harvestCtx.executionKey, () => {
    let batchId = existingBatch?.id;
    if (existingBatch) {
      update('batches', existingBatch.id, data, BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
    } else {
      const record = BatchEntity.create(data);
      add('batches', record, BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
      batchId = record.id;
    }
    if (shouldPlace) {
      writeInitialPlacementCommit({
        operationId,
        batchId,
        locationId: locationSelection.locationId,
        quantity: placeQuantity,
        movedAt: data.purchaseDate || getLocalTodayStr(),
      });
    }
    if (harvestPlan.mode === 'create') {
      const harvestEvent = HarvestEventEntity.create({ operationId, date: harvestPlan.date, notes: null });
      add('harvestEvents', harvestEvent, HarvestEventEntity.validate, HarvestEventEntity.toSupabaseShape, 'harvest_events');
      const ft = data.feedTypeId ? getById('feedTypes', data.feedTypeId) : null;
      const fieldRow = HarvestEventFieldEntity.create({
        operationId, harvestEventId: harvestEvent.id, locationId: harvestPlan.locationId,
        feedTypeId: data.feedTypeId, quantity: data.quantity, weightPerUnitKg: data.weightPerUnitKg,
        dmPct: null, cuttingNumber: ft?.cuttingNumber ?? null, batchId,
      });
      add('harvestEventFields', fieldRow, HarvestEventFieldEntity.validate, HarvestEventFieldEntity.toSupabaseShape, 'harvest_event_fields');
    } else {
      for (const row of getAll('harvestEventFields').filter(f => f.batchId === batchId)) {
        if (row.locationId !== harvestPlan.locationId) {
          update('harvestEventFields', row.id, { locationId: harvestPlan.locationId }, HarvestEventFieldEntity.validate, HarvestEventFieldEntity.toSupabaseShape, 'harvest_event_fields');
        }
      }
    }
    return batchId;
  });
}

// ---------------------------------------------------------------------------
// Batch adjustment sheet (CP-25)
// ---------------------------------------------------------------------------

let batchAdjustSheet = null;

/** Close the batch adjustment sheet if it was ever opened (Feed screen backdrop). */
export function closeBatchAdjustSheet() {
  if (batchAdjustSheet) batchAdjustSheet.close();
}

function reasonSelectOptions(current) {
  const options = ADJUST_REASONS.map(([value, key]) => el('option', { value }, [t(key)]));
  if (current && !ADJUST_REASONS.some(([value]) => value === current)) {
    options.push(el('option', { value: current }, [current]));
  }
  return options;
}

/**
 * @param {object} [opts]
 * @param {string|null} [opts.placeLocationId] - "this place" mode from a By location
 *   row (brief OI0311 §4.5): the field is the quantity at that place and the
 *   difference is applied there; null means the batch's unplaced stock. The
 *   batch_adjustments row keeps batch-level previous / new quantities.
 */
export function openBatchAdjustSheet(batch, operationId, existingAdj = null, opts = {}) {
  if (!batchAdjustSheet) {
    batchAdjustSheet = new Sheet('batch-adjust-sheet-wrap');
  }

  const panel = document.getElementById('batch-adjust-sheet-panel');
  if (!panel) return;
  clear(panel);

  const inputs = {};
  const existingDate = existingAdj
    ? (existingAdj.adjustmentDate || (existingAdj.createdAt || '').slice(0, 10))
    : '';

  const adjustKey = batchAdjustExecutionKey(operationId);
  const placeMode = !existingAdj && Object.prototype.hasOwnProperty.call(opts || {}, 'placeLocationId');
  const placeId = placeMode ? (opts.placeLocationId || null) : null;
  const balanceRows = balancesFor(batch.id);
  const placeRow = placeId ? balanceRows.find(row => row.locationId === placeId) : null;
  const placeQty = placeMode ? Number(placeId ? (placeRow?.quantity ?? 0) : batch.remaining) : null;

  panel.appendChild(el('h2', { className: 'wizard-step-title' }, [t('feed.adjustBatchTitle')]));
  panel.appendChild(el('p', { className: 'form-hint', style: { marginBottom: 'var(--space-4)' } }, [
    placeMode
      ? `${batch.name} — ${placeId ? (locationName(placeId) || '?') : t('feed.noLocation')}`
      : `${batch.name} — ${batch.remaining}/${batch.quantity} ${feedUnitLabel(batch.unit, batch.quantity)}`,
  ]));

  if (!placeMode && balanceRows.length > 1) {
    panel.appendChild(el('label', { className: 'form-label' }, [t('feed.adjustLocation')]));
    inputs.locationId = el('select', {
      className: 'auth-select',
      'data-testid': 'batch-adjust-location',
    }, balanceRows.map(row => el('option', { value: row.locationId }, [
      `${locationName(row.locationId) || '?'} (${row.quantity})`,
    ])));
    panel.appendChild(inputs.locationId);
  }

  // New quantity
  panel.appendChild(el('label', { className: 'form-label', 'data-testid': 'batch-adjust-new-qty-label' }, [
    placeMode && placeId ? t('feed.adjustNewQtyAt', { name: locationName(placeId) || '?' }) : t('feed.adjustNewQty'),
  ]));
  inputs.newQty = el('input', {
    type: 'number', className: 'auth-input settings-input',
    value: existingAdj ? existingAdj.newQty : placeMode ? placeQty : batch.remaining,
    'data-testid': 'batch-adjust-new-qty',
  });
  panel.appendChild(inputs.newQty);

  // Effective date — above the reason dropdown
  panel.appendChild(el('label', { className: 'form-label' }, [t('feed.adjustDate')]));
  inputs.adjustmentDate = el('input', {
    type: 'date', className: 'auth-input',
    value: existingDate || getLocalTodayStr(),
    'data-testid': 'batch-adjust-date',
  });
  panel.appendChild(inputs.adjustmentDate);

  // Reason
  panel.appendChild(el('label', { className: 'form-label' }, [t('feed.adjustReason')]));
  inputs.reason = el('select', {
    className: 'auth-select', 'data-testid': 'batch-adjust-reason',
  }, reasonSelectOptions(existingAdj?.reason));
  if (existingAdj?.reason) inputs.reason.value = existingAdj.reason;
  panel.appendChild(inputs.reason);

  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'batch-adjust-status' });
  panel.appendChild(statusEl);

  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: 'var(--space-5)' } }, [
    el('button', {
      className: 'btn btn-green',
      'data-testid': 'batch-adjust-save',
      onClick: () => {
        clear(statusEl);
        const newQty = parseFloat(inputs.newQty.value);
        if (isNaN(newQty) || newQty < 0) {
          statusEl.appendChild(el('span', {}, [t('validation.quantityNonNegative')]));
          return;
        }
        const adjustmentDate = inputs.adjustmentDate.value || getLocalTodayStr();
        try {
          if (existingAdj) {
            const qtyDiff = newQty - Number(existingAdj.newQty);
            if (qtyDiff !== 0) {
              const balanceError = applyRemainingDelta(batch.id, inputs.locationId?.value || null, qtyDiff);
              if (balanceError) {
                statusEl.appendChild(el('span', {}, [t('feed.moveTooMuch')]));
                return;
              }
            }
            update('batchAdjustments', existingAdj.id, {
              newQty,
              delta: newQty - Number(existingAdj.previousQty),
              reason: inputs.reason.value,
              adjustmentDate,
            }, BatchAdjustmentEntity.validate, BatchAdjustmentEntity.toSupabaseShape, 'batch_adjustments');
          } else {
            const delta = placeMode ? newQty - placeQty : newQty - batch.remaining;
            if (placeMode && delta === 0) {
              batchAdjustSheet.close();
              return;
            }
            // One durable write: the balance, the batch remaining and the adjustment row
            // save together or not at all (a throw rolls all three back).
            try {
              runDurableWrite(adjustKey, () => {
                const balanceError = applyRemainingDelta(batch.id, placeMode ? placeId : (inputs.locationId?.value || null), delta);
                if (balanceError) throw Object.assign(new Error(balanceError), { tooMuch: true });
                const fresh = getById('batches', batch.id);
                const adj = BatchAdjustmentEntity.create({
                  batchId: batch.id,
                  operationId,
                  previousQty: batch.remaining,
                  newQty: fresh?.remaining ?? newQty,
                  delta: (fresh?.remaining ?? newQty) - Number(batch.remaining),
                  reason: inputs.reason.value,
                  adjustmentDate,
                });
                add('batchAdjustments', adj, BatchAdjustmentEntity.validate,
                  BatchAdjustmentEntity.toSupabaseShape, 'batch_adjustments');
                return adj.id;
              });
            } catch (err) {
              if (err.tooMuch) {
                statusEl.appendChild(el('span', {}, [t('feed.moveTooMuch')]));
                return;
              }
              throw err;
            }
          }

          batchAdjustSheet.close();
        } catch (err) {
          statusEl.appendChild(el('span', {}, [err.message]));
        }
      },
    }, [t('action.save')]),
    el('button', {
      className: 'btn btn-outline',
      'data-testid': 'batch-adjust-cancel',
      onClick: () => batchAdjustSheet.close(),
    }, [t('action.cancel')]),
  ]));

  batchAdjustSheet.open();
}
