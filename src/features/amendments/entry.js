import { unitsFor } from '../../data/unit-references.js';
/** @file Amendment entry — CP-40. Amendment flow with NPK preview and multi-paddock distribution. */

import { el, clear } from '../../ui/dom.js';
import { openLocationMapPicker } from '../map/picker.js';
import { t } from '../../i18n/i18n.js';
import { Sheet } from '../../ui/sheet.js';
import { getAll, getById, add, remove, subscribe, runDurableWrite } from '../../data/store.js';
import * as AmendmentEntity from '../../entities/amendment.js';
import * as AmendmentLocationEntity from '../../entities/amendment-location.js';
import { isCalendarDate, optionalFormNumber } from '../../utils/form-values.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { convert, formatMeasure, formatPerArea, shortUnit } from '../../utils/units.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import { formatShortDate } from '../../utils/date-format.js';
import { quantityToKg, unitKgFactor, splitProductAmendment, splitManureAmendment } from './unit-kg.js';
import { openProductSheet, renderAmendmentRefSheetMarkups } from './reference-tables.js';
import { openManureBatchSheet } from './manure.js';
import * as ManureBatchEntity from '../../entities/manure-batch.js';
import * as ManureBatchTransactionEntity from '../../entities/manure-batch-transaction.js';
import { manureCaptureAt, findCaptureBatch, CAPTURE_BATCH_PREFIX, spreadFromStockpile, isCaptureBatch } from '../../calcs/manure-capture.js';

let unsubs = [];

export function renderAmendmentsScreen(container) {
  unsubs.forEach(fn => fn());
  unsubs = [];

  const operations = getAll('operations');
  if (!operations.length) {
    container.appendChild(el('h1', { className: 'screen-heading' }, [t('amendment.amendments')]));
    return;
  }
  const operationId = operations[0].id;

  const screenEl = el('div', { 'data-testid': 'amendments-screen' }, [
    el('div', { className: 'screen-action-bar' }, [
      el('h1', { className: 'screen-heading', style: { marginBottom: '0' } }, [t('amendment.amendments')]),
      el('button', {
        className: 'btn btn-green btn-sm',
        'data-testid': 'amendments-add-btn',
        onClick: () => openAmendmentSheet(null, operationId),
      }, [t('amendment.addAmendment')]),
    ]),
    el('div', { 'data-testid': 'amendments-list' }),
  ]);

  container.appendChild(screenEl);
  renderAmendmentList(container, operationId);
  unsubs.push(subscribe('amendments', () => renderAmendmentList(container, operationId)));
  unsubs.push(subscribe('amendmentLocations', () => renderAmendmentList(container, operationId)));
}

/**
 * OI-0344a A7: "N {n} · P {p} · K {k} {lb|kg}" summed over the amendment's field rows. A nutrient null on
 * every field shows "—"; null on some fields adds " (partial)".
 */
function amendmentNpkText(amendment, amendLocs) {
  const imperial = getUnitSystem() === 'imperial';
  const parts = {};
  let partial = false;
  let anyValue = false;
  for (const key of ['nKg', 'pKg', 'kKg']) {
    const values = amendLocs.map(al => al[key]).filter(v => v != null && Number.isFinite(Number(v)));
    if (!values.length) { parts[key] = '—'; continue; }
    if (values.length < amendLocs.length) partial = true;
    anyValue = true;
    parts[key] = formatMeasure(values.reduce((sum, v) => sum + Number(v), 0), 'npk', { decimals: 1, unitInHeader: true });
  }
  const text = t(anyValue ? 'amendment.listNpk' : 'amendment.listNpkNone', {
    n: parts.nKg, p: parts.pKg, k: parts.kKg, unit: imperial ? 'lb' : 'kg',
  });
  return partial ? text + t('amendment.listNpkPartial') : text;
}

function renderAmendmentList(rootContainer, operationId) {
  const listEl = rootContainer.querySelector('[data-testid="amendments-list"]');
  if (!listEl) return;
  clear(listEl);

  const amendments = getAll('amendments').filter(a => a.operationId === operationId);
  if (!amendments.length) {
    listEl.appendChild(el('p', {
      className: 'form-hint',
      'data-testid': 'amendments-empty',
    }, [t('amendment.amendmentEmpty')]));
    return;
  }

  const sorted = [...amendments].sort((a, b) => (b.appliedAt || '').localeCompare(a.appliedAt || ''));
  const inputProducts = getAll('inputProducts');
  const manureBatches = getAll('manureBatches');
  const inputProductUnits = getAll('inputProductUnits');

  for (const amendment of sorted) {
    // OI-0344a A7: the row date reads as a date ("Mar 24, 26"), not YYYY-MM-DD.
    const date = amendment.appliedAt ? formatShortDate(amendment.appliedAt.slice(0, 10)) : '';
    let sourceName = amendment.sourceType;
    if (amendment.sourceType === 'product' && amendment.inputProductId) {
      const prod = inputProducts.find(p => p.id === amendment.inputProductId);
      if (prod) sourceName = prod.name;
    } else if (amendment.sourceType === 'manure' && amendment.manureBatchId) {
      const batch = manureBatches.find(b => b.id === amendment.manureBatchId);
      if (batch) sourceName = batch.label;
    }

    let qtyLabel = '';
    if (amendment.totalQty != null) {
      const unit = amendment.qtyUnitId
        ? inputProductUnits.find(u => u.id === amendment.qtyUnitId)
        : null;
      qtyLabel = `${amendment.totalQty}${unit ? ' ' + unit.name : ''}`;
    }

    const amendLocs = getAll('amendmentLocations').filter(al => al.amendmentId === amendment.id);
    const paddockNames = amendLocs.map(al => {
      const loc = getById('locations', al.locationId);
      return loc ? loc.name : '?';
    }).join(', ');

    listEl.appendChild(el('div', {
      className: 'card',
      style: { padding: '12px 14px', marginBottom: 'var(--space-3)' },
      'data-testid': `amendment-${amendment.id}`,
    }, [
      el('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' } }, [
        el('div', {}, [
          el('div', { style: { fontWeight: '600', fontSize: '14px' } }, [sourceName]),
          el('div', { className: 'ft-row-detail' }, [
            [date, qtyLabel, paddockNames].filter(Boolean).join(' · '),
          ]),
          el('div', { className: 'ft-row-detail', 'data-testid': `amendment-npk-${amendment.id}` }, [amendmentNpkText(amendment, amendLocs)]),
          amendment.costOverride != null
            ? el('div', { className: 'form-hint' }, [t('event.costDisplay', { value: amendment.costOverride })])
            : el('span', {}),
        ]),
        el('button', {
          className: 'btn btn-outline btn-xs',
          'data-testid': `amendment-delete-${amendment.id}`,
          onClick: () => {
            if (window.confirm(t('amendment.confirmDelete'))) {
              const txns = getAll('manureBatchTransactions').filter(tx => tx.amendmentId === amendment.id);
              for (const tx of txns) remove('manureBatchTransactions', tx.id, 'manure_batch_transactions');
              const locs = getAll('amendmentLocations').filter(al => al.amendmentId === amendment.id);
              for (const loc of locs) remove('amendmentLocations', loc.id, 'amendment_locations');
              remove('amendments', amendment.id, 'amendments');
            }
          },
        }, [t('action.delete')]),
      ]),
    ]));
  }
}

let amendmentSheet = null;

export function openAmendmentSheet(existing, operationId) {
  if (!document.getElementById('amendment-sheet-wrap')) document.body.appendChild(el('div', { className: 'sheet-wrap', id: 'amendment-sheet-wrap' }, [
    el('div', { className: 'sheet-backdrop', onClick: () => amendmentSheet?.close() }),
    el('div', { className: 'sheet-panel', id: 'amendment-sheet-panel' }),
  ]));
  const executionKey = JSON.stringify([operationId, 'amendment', crypto.randomUUID(), 1]);
  let committed = false;
  if (!amendmentSheet) amendmentSheet = new Sheet('amendment-sheet-wrap');
  // OI-0344a A2: an "Add one" watch on the store ends when this sheet closes.
  let pendingWatch = null;
  amendmentSheet.onClose = () => { pendingWatch?.(); pendingWatch = null; };
  const panel = document.getElementById('amendment-sheet-panel');
  if (!panel) return;
  clear(panel);

  const todayStr = getLocalTodayStr();
  let inputProducts = getAll('inputProducts').filter(p => !p.archived);
  let manureBatches = getAll('manureBatches').filter(b => b.operationId === operationId);
  const inputProductUnits = unitsFor('inputProductUnits', operationId, { selectedId: existing?.qtyUnitId });
  const locations = getAll('locations').filter(l => !l.archived && l.type === 'land');
  const spreaders = getAll('spreaders').filter(s => !s.archived);

  const sourceState = { value: existing?.sourceType || 'product' };
  const selectedLocations = new Set(
    existing ? getAll('amendmentLocations').filter(al => al.amendmentId === existing.id).map(al => al.locationId) : []
  );

  panel.appendChild(el('h2', { className: 'wizard-step-title' }, [t('amendment.addAmendment')]));

  // Date
  panel.appendChild(el('label', { className: 'form-label' }, [t('amendment.amendmentDate')]));
  const dateInput = el('input', {
    type: 'date', className: 'auth-input',
    value: existing?.appliedAt?.slice(0, 10) || todayStr,
    'data-testid': 'amendment-date',
  });
  panel.appendChild(dateInput);

  // Source type toggle
  panel.appendChild(el('label', { className: 'form-label' }, [t('amendment.sourceType')]));
  const sourceRow = el('div', { className: 'btn-row', 'data-testid': 'amendment-source-type' });
  const renderSourceToggle = () => {
    clear(sourceRow);
    sourceRow.appendChild(el('button', {
      className: `btn btn-sm ${sourceState.value === 'product' ? 'btn-green' : 'btn-outline'}`,
      'data-testid': 'amendment-source-product',
      onClick: () => { sourceState.value = 'product'; renderSourceToggle(); renderSourcePicker(); },
    }, [t('amendment.sourceProduct')]));
    sourceRow.appendChild(el('button', {
      className: `btn btn-sm ${sourceState.value === 'manure' ? 'btn-green' : 'btn-outline'}`,
      'data-testid': 'amendment-source-manure',
      onClick: () => { sourceState.value = 'manure'; renderSourceToggle(); renderSourcePicker(); },
    }, [t('amendment.sourceManure')]));
  };
  renderSourceToggle();
  panel.appendChild(sourceRow);

  // Source picker (product or manure batch)
  const sourcePickerEl = el('div', {});
  panel.appendChild(sourcePickerEl);

  let productSelect = null;
  let manureBatchSelect = null;
  let pickedProductId = existing?.inputProductId || null;
  let pickedManureBatchId = existing?.manureBatchId || null;
  let confinementId = null;
  let amountMode = 'all';
  let useTyped = false;
  // OI-0344a A6: shown under the product picker when the chosen product has no N, P or K.
  const npkWarningEl = el('div', { className: 'form-hint', 'data-testid': 'amendment-npk-warning' });

  // OI-0344a A2: watch the store for the record an "Add one" sheet saves, then pick it here.
  const watchForNew = (type, pick) => {
    pendingWatch?.();
    const before = new Set(getAll(type).map(r => r.id));
    const stop = subscribe(type, () => {
      const fresh = getAll(type).find(r => !before.has(r.id) && !r.archived
        && (type !== 'manureBatches' || r.operationId === operationId));
      if (!fresh) return;
      stop();
      pendingWatch = null;
      pick(fresh);
    });
    pendingWatch = stop;
  };
  const openAddProduct = () => {
    // The product sheet DOM is normally mounted by Settings; mount whatever is missing.
    for (const wrap of renderAmendmentRefSheetMarkups()) {
      if (!document.getElementById(wrap.id)) document.body.appendChild(wrap);
    }
    const wrap = document.getElementById('product-sheet-wrap');
    if (wrap) wrap.style.zIndex = '220';
    watchForNew('inputProducts', (product) => {
      inputProducts = getAll('inputProducts').filter(p => !p.archived);
      pickedProductId = product.id;
      renderSourcePicker();
      applyProductUnit();
    });
    openProductSheet(null, operationId, getAll('inputProductCategories').filter(c => !c.archived));
  };
  const openAddManureBatch = () => {
    // The manure batch sheet DOM lives on the Manure screen; mount it when it is missing.
    if (!document.getElementById('manure-batch-sheet-wrap')) {
      document.body.appendChild(el('div', { className: 'sheet-wrap', id: 'manure-batch-sheet-wrap' }, [
        el('div', { className: 'sheet-backdrop', onClick: () => new Sheet('manure-batch-sheet-wrap').close() }),
        el('div', { className: 'sheet-panel', id: 'manure-batch-sheet-panel' }),
      ]));
    }
    document.getElementById('manure-batch-sheet-wrap').style.zIndex = '220';
    watchForNew('manureBatches', (batch) => {
      manureBatches = getAll('manureBatches').filter(b => b.operationId === operationId);
      pickedManureBatchId = batch.id;
      renderSourcePicker();
    });
    openManureBatchSheet(null, operationId);
  };
  const addOneRow = (messageKey, testid, onClick) => el('div', { className: 'form-hint', 'data-testid': `${testid}-row` }, [
    el('span', {}, [t(messageKey)]),
    ' ',
    el('button', { type: 'button', className: 'btn btn-outline btn-xs', 'data-testid': testid, onClick }, [t('amendment.addOne')]),
  ]);

  const renderSourcePicker = () => {
    clear(sourcePickerEl);
    if (sourceState.value === 'product') {
      sourcePickerEl.appendChild(el('label', { className: 'form-label' }, [t('amendment.product')]));
      productSelect = el('select', {
        className: 'auth-select', 'data-testid': 'amendment-product',
      }, [
        el('option', { value: '' }, ['—']),
        ...inputProducts.map(p => el('option', { value: p.id }, [p.name])),
      ]);
      if (pickedProductId) productSelect.value = pickedProductId;
      productSelect.addEventListener('change', () => {
        pickedProductId = productSelect.value || null;
        applyProductUnit();
        updateNpkPreview();
      });
      sourcePickerEl.appendChild(productSelect);
      if (!inputProducts.length) sourcePickerEl.appendChild(addOneRow('amendment.noProducts', 'amendment-add-product', openAddProduct));
      sourcePickerEl.appendChild(npkWarningEl);
    } else {
      const confinements = getAll('locations').filter(l => !l.archived && l.type === 'confinement' && l.operationId === operationId);
      sourcePickerEl.appendChild(el('label', { className: 'form-label' }, [t('amendment.fromConfinement')]));
      const confinementSelect = el('select', {
        className: 'auth-select', 'data-testid': 'amendment-confinement',
      }, [
        el('option', { value: '' }, ['—']),
        ...confinements.map(l => el('option', { value: l.id }, [l.name])),
      ]);
      if (confinementId) confinementSelect.value = confinementId;
      confinementSelect.addEventListener('change', () => {
        confinementId = confinementSelect.value || null;
        renderSourcePicker();
      });
      sourcePickerEl.appendChild(confinementSelect);
      const summary = el('div', { className: 'form-hint', 'data-testid': 'amendment-stockpile' });
      const picked = confinements.find(l => l.id === confinementId) || null;
      summary.appendChild(el('span', {}, [manureSummaryText(picked, dateInput.value)]));
      sourcePickerEl.appendChild(summary);
      if (useTyped) {
        const typed = manureBatches.filter(b => !isCaptureBatch(b, getAll('locations')));
        sourcePickerEl.appendChild(el('label', { className: 'form-label' }, [t('amendment.manureBatch')]));
        manureBatchSelect = el('select', {
          className: 'auth-select', 'data-testid': 'amendment-manure-batch',
        }, [
          el('option', { value: '' }, ['—']),
          ...typed.map(b => el('option', { value: b.id }, [b.label])),
        ]);
        if (pickedManureBatchId) manureBatchSelect.value = pickedManureBatchId;
        manureBatchSelect.addEventListener('change', () => {
          pickedManureBatchId = manureBatchSelect.value || null;
          updateNpkPreview();
        });
        sourcePickerEl.appendChild(manureBatchSelect);
        if (!typed.length) sourcePickerEl.appendChild(addOneRow('amendment.noManureBatches', 'amendment-add-manure-batch', openAddManureBatch));
      } else {
        manureBatchSelect = null;
      }
    }
    updateUnitExtras();
    updateNpkPreview();
  };

  // OI-0344a A5: choosing a product sets the unit to the product's own unit (still changeable).
  function applyProductUnit() {
    const prod = inputProducts.find(p => p.id === productSelect?.value);
    const unit = prod?.unitId ? getById('inputProductUnits', prod.unitId) : null;
    if (unit && !unit.archived && [...unitSelect.options].some(o => o.value === unit.id && !o.disabled)) unitSelect.value = unit.id;
    updateUnitExtras();
  }
  // Initialize the picker only once its preview and quantity controls exist.

  const amountWrap = el('div', { 'data-testid': 'amendment-amount', style: { display: 'none' } });
  amountWrap.appendChild(el('label', { className: 'form-label' }, [t('amendment.amount')]));
  const amountAll = el('input', { type: 'radio', name: 'amendment-amount', value: 'all', 'data-testid': 'amendment-amount-all' });
  const amountPart = el('input', { type: 'radio', name: 'amendment-amount', value: 'part', 'data-testid': 'amendment-amount-part' });
  amountAll.checked = true;
  const partPercentInput = el('input', {
    type: 'number', min: '0', step: 'any', className: 'auth-input settings-input',
    'data-testid': 'amendment-part-percent', style: { maxWidth: '120px' },
  });
  amountAll.addEventListener('change', () => { amountMode = 'all'; updateNpkPreview(); });
  amountPart.addEventListener('change', () => { amountMode = 'part'; updateNpkPreview(); });
  partPercentInput.addEventListener('input', () => { amountMode = 'part'; amountPart.checked = true; updateNpkPreview(); });
  amountWrap.appendChild(el('label', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, [amountAll, t('amendment.amountAll')]));
  amountWrap.appendChild(el('label', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, [
    amountPart, t('amendment.amountPart'), partPercentInput,
  ]));
  panel.appendChild(amountWrap);

  const typedToggle = el('input', { type: 'checkbox', 'data-testid': 'amendment-use-typed' });
  typedToggle.addEventListener('change', () => {
    useTyped = typedToggle.checked;
    renderSourcePicker();
  });
  const typedWrap = el('label', {
    'data-testid': 'amendment-use-typed-wrap', style: { display: 'none', gap: '8px', alignItems: 'center' },
  }, [typedToggle, t('amendment.useTyped')]);
  panel.appendChild(typedWrap);

  // Quantity + unit
  const qtyLabel = el('label', { className: 'form-label' }, [t('amendment.quantity')]);
  panel.appendChild(qtyLabel);
  const qtyRow = el('div', { style: { display: 'flex', gap: 'var(--space-3)' } });
  const qtyInput = el('input', {
    type: 'number', className: 'auth-input settings-input',
    value: existing?.totalQty ?? '',
    'data-testid': 'amendment-qty',
  });
  const unitSelect = el('select', {
    className: 'auth-select', style: { maxWidth: '120px' },
    'data-testid': 'amendment-unit',
  }, [
    el('option', { value: '' }, ['—']),
    ...inputProductUnits.map(u => el('option', { value: u.id, disabled: !!u.archived }, [u.name + (u.archived ? ` · ${t('unitCatalog.archived')}` : '')])),
  ]);
  if (existing?.qtyUnitId) unitSelect.value = existing.qtyUnitId;
  qtyInput.addEventListener('input', updateNpkPreview);
  qtyRow.appendChild(qtyInput);
  qtyRow.appendChild(unitSelect);
  // OI-0344a A3: "ton (US, 2,000 lb)" beside a ton unit (Product source).
  const unitHintEl = el('span', { className: 'form-hint', 'data-testid': 'amendment-unit-hint', style: { alignSelf: 'center' } });
  qtyRow.appendChild(unitHintEl);
  panel.appendChild(qtyRow);

  // OI-0344a A3: a unit with no fixed kg conversion (bag, gallon, custom) needs "kg per {unit}".
  const kgPerUnitLabel = el('label', { className: 'form-label' });
  const kgPerUnitInput = el('input', {
    type: 'number', min: '0', step: 'any', className: 'auth-input settings-input',
    'data-testid': 'amendment-kg-per-unit',
  });
  kgPerUnitInput.addEventListener('input', updateNpkPreview);
  const kgPerUnitWrap = el('div', { 'data-testid': 'amendment-kg-per-unit-wrap', style: { display: 'none' } }, [kgPerUnitLabel, kgPerUnitInput]);
  panel.appendChild(kgPerUnitWrap);
  const selectedUnitName = () => getById('inputProductUnits', unitSelect.value)?.name ?? '';
  function updateUnitExtras() {
    const name = selectedUnitName();
    const manure = sourceState.value === 'manure';
    const showQty = !manure || useTyped;
    qtyLabel.style.display = showQty ? '' : 'none';
    qtyRow.style.display = showQty ? '' : 'none';
    amountWrap.style.display = manure && confinementId && !useTyped ? '' : 'none';
    typedWrap.style.display = manure ? 'flex' : 'none';
    unitHintEl.textContent = showQty && name.trim().toLowerCase() === 'ton' ? t('amendment.tonHint') : '';
    const needsKg = showQty && Boolean(unitSelect.value) && unitKgFactor(name) == null;
    kgPerUnitWrap.style.display = needsKg ? '' : 'none';
    kgPerUnitLabel.textContent = needsKg ? t('amendment.kgPerUnit', { unit: name }) : '';
  }

  function manureRows() {
    return {
      date: dateInput.value,
      today: getLocalTodayStr(),
      events: getAll('events'),
      paddockWindows: getAll('eventPaddockWindows'),
      groupWindows: getAll('eventGroupWindows'),
      memberships: getAll('animalGroupMemberships'),
      animals: getAll('animals'),
      animalClasses: getAll('animalClasses'),
      animalWeightRecords: getAll('animalWeightRecords'),
      locations: getAll('locations'),
      amendments: getAll('amendments'),
      amendmentLocations: getAll('amendmentLocations'),
      manureBatches: getAll('manureBatches'),
    };
  }

  function manureSummaryText(loc, date) {
    if (!getAll('locations').some(l => !l.archived && l.type === 'confinement' && l.operationId === operationId)) {
      return t('amendment.noConfinement');
    }
    if (!loc) return t('amendment.chooseConfinement');
    const cap = manureCaptureAt(loc, manureRows());
    if (!cap.estimated) return t('amendment.setCapturePercent', { name: loc.name });
    const imperial = getUnitSystem() === 'imperial';
    const fmt = (kg) => formatMeasure(kg, 'npk', { decimals: 1, unitInHeader: true });
    let text = t('amendment.stockpileLine', {
      date: formatShortDate(date), n: fmt(cap.stockpile.n), p: fmt(cap.stockpile.p), k: fmt(cap.stockpile.k), unit: imperial ? 'lb' : 'kg',
    });
    text += ' ' + t('amendment.animalDaysLine', { days: String(Math.round(cap.animalDays)), capture: String(cap.capturePercent) });
    if (cap.exceedsCapture) text += t('amendment.exceedsCapture');
    if (cap.partial) text += t('amendment.listNpkPartial');
    return text;
  }

  function manureFraction() {
    if (amountMode !== 'part') return 1;
    const pct = parseFloat(partPercentInput.value);
    return Number.isFinite(pct) ? pct / 100 : null;
  }

  function estimateSpread(loc) {
    const cap = manureCaptureAt(loc, manureRows());
    const fraction = manureFraction();
    if (!cap.estimated || fraction == null) return { cap, fraction, spread: null };
    return { cap, fraction, spread: spreadFromStockpile(cap.stockpile, fraction) };
  }

  // Spreader
  panel.appendChild(el('label', { className: 'form-label' }, [t('amendment.spreader')]));
  const spreaderSelect = el('select', {
    className: 'auth-select', 'data-testid': 'amendment-spreader',
  }, [
    el('option', { value: '' }, ['—']),
    ...spreaders.map(s => el('option', { value: s.id }, [s.name])),
  ]);
  if (existing?.spreaderId) spreaderSelect.value = existing.spreaderId;
  panel.appendChild(spreaderSelect);

  // Cost override
  panel.appendChild(el('label', { className: 'form-label' }, [t('amendment.costOverride')]));
  const costInput = el('input', {
    type: 'number', className: 'auth-input settings-input',
    value: existing?.costOverride ?? '',
    'data-testid': 'amendment-cost',
  });
  panel.appendChild(costInput);

  // NPK preview
  panel.appendChild(el('label', { className: 'form-label' }, [t('amendment.npkPreview')]));
  const npkPreviewEl = el('div', {
    className: 'form-hint',
    'data-testid': 'amendment-npk-preview',
    style: { marginBottom: 'var(--space-3)', fontFamily: 'monospace' },
  });
  panel.appendChild(npkPreviewEl);
  // OI-0344a A7 / A4: rate line and the even-split note (Product source only).
  const rateEl = el('div', { className: 'form-hint', 'data-testid': 'amendment-rate' });
  const splitNoteEl = el('div', { className: 'form-hint', 'data-testid': 'amendment-split-note' });
  panel.appendChild(rateEl);
  panel.appendChild(splitNoteEl);
  renderSourcePicker();
  dateInput.addEventListener('change', () => renderSourcePicker());
  unitSelect.addEventListener('change', () => { updateUnitExtras(); updateNpkPreview(); });

  function chosenFieldLocations() {
    return [...selectedLocations].map(id => getById('locations', id)).filter(Boolean);
  }

  function showSplitNotes(fieldLocations, { rateQty = null, rateUnit = '' } = {}) {
    if (!fieldLocations.length) return;
    const probe = splitManureAmendment({ quantity: 1, nutrients: {}, locations: fieldLocations, stampQty: false });
    if (probe.missingArea) {
      rateEl.appendChild(el('span', {}, [t('amendment.areaMissing', { names: probe.missingArea.join(', ') })]));
      return;
    }
    if (probe.evenSplit) splitNoteEl.appendChild(el('span', {}, [t('amendment.splitEvenly')]));
    if (rateQty != null && probe.totalAreaHa) {
      const rate = formatPerArea(rateQty / probe.totalAreaHa, 'count', { decimals: 1, unitInHeader: true });
      rateEl.appendChild(el('span', {}, [t('amendment.rateLine', { rate, unit: rateUnit, area: shortUnit('area') })]));
    } else if (rateQty != null && probe.evenSplit) {
      rateEl.appendChild(el('span', {}, [t('amendment.rateNoArea')]));
    }
  }

  function updateRate() {
    clear(rateEl);
    clear(splitNoteEl);
    const chosen = chosenFieldLocations();
    if (sourceState.value === 'product') {
      const qty = parseFloat(qtyInput.value);
      if (!Number.isFinite(qty) || qty <= 0 || !unitSelect.value || !chosen.length) return;
      showSplitNotes(chosen, { rateQty: qty, rateUnit: selectedUnitName() });
      return;
    }
    if (!useTyped) {
      if (chosen.length) showSplitNotes(chosen);
      return;
    }
    const qty = parseFloat(qtyInput.value);
    if (!Number.isFinite(qty) || qty <= 0 || !unitSelect.value || !chosen.length) return;
    showSplitNotes(chosen, { rateQty: qty, rateUnit: selectedUnitName() });
  }

  function manureGroupLine(nKg, pKg, kKg) {
    const imperial = getUnitSystem() === 'imperial';
    const fmt = (kg) => (kg == null ? '—' : formatMeasure(kg, 'npk', { decimals: 1, unitInHeader: true }));
    npkPreviewEl.appendChild(el('span', {}, [t('amendment.listNpk', {
      n: fmt(nKg), p: fmt(pKg), k: fmt(kKg), unit: imperial ? 'lb' : 'kg',
    })]));
  }

  function updateNpkPreview() {
    clear(npkPreviewEl);
    clear(npkWarningEl);
    updateRate();
    const prod = sourceState.value === 'product' && productSelect?.value ? inputProducts.find(p => p.id === productSelect.value) : null;
    if (prod && prod.nPct == null && prod.pPct == null && prod.kPct == null) npkWarningEl.appendChild(el('span', {}, [t('amendment.noNpkWarning')]));
    if (sourceState.value === 'manure' && !useTyped) {
      const loc = getAll('locations').find(l => l.id === confinementId);
      if (!loc) {
        npkPreviewEl.appendChild(el('span', {}, [t('amendment.npkPreviewEmpty')]));
        return;
      }
      const { cap, spread } = estimateSpread(loc);
      if (!cap.estimated || !spread) {
        npkPreviewEl.appendChild(el('span', {}, [t('amendment.setCapturePercent', { name: loc.name })]));
        return;
      }
      manureGroupLine(spread.n, spread.p, spread.k);
      return;
    }
    const qty = parseFloat(qtyInput.value);
    if (!Number.isFinite(qty) || qty <= 0) {
      npkPreviewEl.appendChild(el('span', {}, [t('amendment.npkPreviewEmpty')]));
      return;
    }
    // Product preview stays at 2 decimals. Manure uses 1 decimal, same as the list.
    const npkLine = (qty, nPct, pPct, kPct) => {
      const npk = pct => (pct != null ? formatMeasure((pct / 100) * qty, 'npk', { decimals: 2 }) : '—');
      npkPreviewEl.appendChild(el('span', {}, [`N: ${npk(nPct)}  P: ${npk(pPct)}  K: ${npk(kPct)}`]));
    };
    if (sourceState.value === 'product') {
      const conv = unitSelect.value ? quantityToKg(qty, selectedUnitName(), parseFloat(kgPerUnitInput.value)) : { needsKgPerUnit: true };
      if (!prod || conv.needsKgPerUnit || (prod.nPct == null && prod.pPct == null && prod.kPct == null)) {
        npkPreviewEl.appendChild(el('span', {}, [t('amendment.npkPreviewNoData')]));
        return;
      }
      npkLine(conv.kg, prod.nPct, prod.pPct, prod.kPct);
      return;
    }
    const batch = manureBatches.find(b => b.id === manureBatchSelect?.value);
    const conv = unitSelect.value ? quantityToKg(qty, selectedUnitName(), parseFloat(kgPerUnitInput.value)) : { needsKgPerUnit: true };
    if (!batch || !(Number(batch.estimatedVolumeKg) > 0) || conv.needsKgPerUnit) {
      npkPreviewEl.appendChild(el('span', {}, [t('amendment.npkPreviewNoData')]));
      return;
    }
    const ratio = conv.kg / Number(batch.estimatedVolumeKg);
    manureGroupLine(
      batch.nKg == null ? null : Number(batch.nKg) * ratio,
      batch.pKg == null ? null : Number(batch.pKg) * ratio,
      batch.kKg == null ? null : Number(batch.kKg) * ratio,
    );
  }

  // Paddock multi-select
  panel.appendChild(el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, [
    el('label', { className: 'form-label', style: { margin: '0' } }, [t('amendment.paddocks')]),
    el('button', { type: 'button', className: 'btn btn-outline btn-sm', onClick: () => openLocationMapPicker({
      title: 'Add a paddock',
      onSelect: (id) => {
        selectedLocations.add(id);
        const box = document.getElementById(`amend-loc-${id}`);
        if (box) box.checked = true;
        applyFieldFilter();
        updateRate();
      },
    }) }, ['Pick on map']),
  ]));
  // OI-0344a A8: filter the field list by name or field code; checked fields always stay visible.
  const fieldFilterInput = el('input', {
    type: 'text', className: 'auth-input', placeholder: t('amendment.filterFields'),
    'data-testid': 'amendment-field-filter',
  });
  panel.appendChild(fieldFilterInput);
  const fieldRows = [];
  const applyFieldFilter = () => {
    const q = fieldFilterInput.value.trim().toLowerCase();
    for (const { loc, row } of fieldRows) {
      const match = !q || (loc.name || '').toLowerCase().includes(q) || (loc.fieldCode || '').toLowerCase().includes(q);
      row.style.display = match || selectedLocations.has(loc.id) ? 'flex' : 'none';
    }
  };
  fieldFilterInput.addEventListener('input', applyFieldFilter);
  const paddockListEl = el('div', { 'data-testid': 'amendment-paddocks', style: { marginBottom: 'var(--space-3)' } });
  for (const loc of locations) {
    const checked = selectedLocations.has(loc.id);
    const row = el('div', {
      style: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)', marginBottom: '4px' },
    });
    const cb = el('input', {
      type: 'checkbox', id: `amend-loc-${loc.id}`,
      'data-testid': `amendment-loc-${loc.id}`,
    });
    cb.checked = checked;
    cb.addEventListener('change', () => {
      if (cb.checked) selectedLocations.add(loc.id);
      else selectedLocations.delete(loc.id);
      updateRate();
    });
    fieldRows.push({ loc, row });
    row.appendChild(cb);
    row.appendChild(el('label', { htmlFor: `amend-loc-${loc.id}`, style: { cursor: 'pointer' } }, [loc.name]));
    const hectares = loc.areaHectares ?? loc.areaHa;
    if (hectares != null) { const imperial = getUnitSystem() === 'imperial'; row.appendChild(el('span', { className: 'form-hint' }, [`${(imperial ? convert(hectares, 'area', 'toImperial') : hectares).toFixed(2)} ${imperial ? 'ac' : 'ha'}`])); }
    paddockListEl.appendChild(row);
  }
  panel.appendChild(paddockListEl);

  // Notes
  panel.appendChild(el('label', { className: 'form-label' }, [t('amendment.notes')]));
  const notesInput = el('textarea', {
    className: 'auth-input',
    value: existing?.notes || '',
    'data-testid': 'amendment-notes',
    style: { minHeight: '40px', resize: 'vertical' },
  });
  panel.appendChild(notesInput);

  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'amendment-status' });
  panel.appendChild(statusEl);

  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: 'var(--space-5)' } }, [
    el('button', {
      className: 'btn btn-green',
      'data-testid': 'amendment-save',
      onClick: () => {
        clear(statusEl);
        try {
          if (committed) return;
          if (!isCalendarDate(dateInput.value)) throw new Error(t('manualEntry.invalidDate'));
          const cost = optionalFormNumber(costInput.value);
          if (cost !== null && cost < 0) throw new Error(t('manualEntry.invalidNumber'));
          const manureMode = sourceState.value === 'manure';
          const typed = manureMode && useTyped;
          let qty = null;
          let unit = null;
          let product = null;
          let manure = null;
          let createdBatch = null;
          let nutrients = null;
          let volumeKg = null;
          let typedFactor = null;
          if (!manureMode || typed) {
            qty = optionalFormNumber(qtyInput.value);
            if (qty === null || qty <= 0) throw new Error(t('manualEntry.invalidNumber'));
            unit = getById('inputProductUnits', unitSelect.value);
            if (!unit || unit.archived) throw new Error(t('manualEntry.invalidReference'));
          }
          if (!manureMode) {
            product = getById('inputProducts', productSelect?.value);
            if (!product || product.archived) throw new Error(t('manualEntry.invalidReference'));
          } else if (typed) {
            manure = getById('manureBatches', manureBatchSelect?.value);
            if (!manure || manure.operationId !== operationId || isCaptureBatch(manure, getAll('locations'))) throw new Error(t('manualEntry.invalidReference'));
            if (!(Number(manure.estimatedVolumeKg) > 0)) throw new Error(t('amendment.estimatedVolumeRequired'));
            const conv = quantityToKg(qty, unit.name, parseFloat(kgPerUnitInput.value));
            if (conv.needsKgPerUnit) throw new Error(t('amendment.kgPerUnitRequired', { unit: unit.name }));
            volumeKg = conv.kg;
            if (conv.typed) typedFactor = conv.factor;
            const ratio = volumeKg / Number(manure.estimatedVolumeKg);
            nutrients = {
              nKg: manure.nKg == null ? null : Number(manure.nKg) * ratio,
              pKg: manure.pKg == null ? null : Number(manure.pKg) * ratio,
              kKg: manure.kKg == null ? null : Number(manure.kKg) * ratio,
            };
          } else {
            const confinements = getAll('locations').filter(l => !l.archived && l.type === 'confinement' && l.operationId === operationId);
            if (!confinements.length) throw new Error(t('amendment.noConfinement'));
            const loc = confinements.find(l => l.id === confinementId);
            if (!loc) throw new Error(t('amendment.chooseConfinement'));
            const fraction = manureFraction();
            if (fraction == null || !(fraction > 0)) throw new Error(t('amendment.partPercentInvalid'));
            const estimated = estimateSpread(loc);
            if (!estimated.cap.estimated) throw new Error(t('amendment.setCapturePercent', { name: loc.name }));
            const spread = estimated.spread;
            if (!(spread.n > 0) && !(spread.p > 0) && !(spread.k > 0)) throw new Error(t('amendment.nothingLeft', { name: loc.name }));
            nutrients = { nKg: spread.n, pKg: spread.p, kKg: spread.k };
            manure = findCaptureBatch(loc.id, getAll('manureBatches'), getAll('locations'));
            if (!manure) {
              createdBatch = ManureBatchEntity.create({
                operationId,
                label: `${CAPTURE_BATCH_PREFIX}${loc.name}`,
                sourceLocationId: loc.id,
                estimatedVolumeKg: null,
                nKg: null,
                pKg: null,
                kKg: null,
                captureDate: null,
              });
              const batchValid = ManureBatchEntity.validate(createdBatch);
              if (!batchValid.valid) throw new Error(batchValid.errors.join('; '));
              manure = createdBatch;
            }
          }
          if (spreaderSelect.value && !getById('spreaders', spreaderSelect.value)) throw new Error(t('manualEntry.invalidReference'));
          if (!selectedLocations.size || [...selectedLocations].some(id => { const loc = getById('locations', id); return !loc || loc.archived || loc.type !== 'land' || loc.operationId !== operationId; })) throw new Error(t('manualEntry.invalidReference'));

          let notes = notesInput.value.trim() || null;
          const fieldLocations = [...selectedLocations].map(id => getById('locations', id));
          let splitRows = null;
          if (!manureMode) {
            const conv = quantityToKg(qty, unit.name, parseFloat(kgPerUnitInput.value));
            if (conv.needsKgPerUnit) throw new Error(t('amendment.kgPerUnitRequired', { unit: unit.name }));
            const split = splitProductAmendment({ quantity: qty, totalKg: conv.kg, product, locations: fieldLocations });
            if (split.missingArea) throw new Error(t('amendment.areaMissing', { names: split.missingArea.join(', ') }));
            splitRows = split.rows;
            if (conv.typed) notes = [notes, t('amendment.kgPerUnitNote', { unit: unit.name, kg: String(conv.factor) })].filter(Boolean).join(' · ');
          } else {
            const split = splitManureAmendment({ quantity: typed ? qty : null, nutrients, locations: fieldLocations, stampQty: typed });
            if (split.missingArea) throw new Error(t('amendment.areaMissing', { names: split.missingArea.join(', ') }));
            splitRows = split.rows;
            if (typedFactor != null) notes = [notes, t('amendment.kgPerUnitNote', { unit: unit.name, kg: String(typedFactor) })].filter(Boolean).join(' · ');
          }

          const amendmentData = AmendmentEntity.create({
            operationId,
            appliedAt: new Date(dateInput.value + 'T12:00:00Z').toISOString(),
            sourceType: sourceState.value,
            inputProductId: !manureMode && productSelect?.value ? productSelect.value : null,
            manureBatchId: manureMode ? manure.id : null,
            spreaderId: spreaderSelect.value || null,
            totalQty: manureMode && !typed ? null : qty,
            qtyUnitId: manureMode && !typed ? null : (unitSelect.value || null),
            costOverride: cost,
            notes,
          });

          const allocations = [];
          const valid = AmendmentEntity.validate(amendmentData); if (!valid.valid) throw new Error(valid.errors.join('; '));

          const rows = splitRows;
          let useTxn = null;
          if (typed) {
            useTxn = ManureBatchTransactionEntity.create({
              operationId,
              batchId: manure.id,
              type: 'use',
              transactionDate: dateInput.value,
              volumeKg,
              amendmentId: amendmentData.id,
              sourceEventId: null,
            });
            const txnValid = ManureBatchTransactionEntity.validate(useTxn);
            if (!txnValid.valid) throw new Error(txnValid.errors.join('; '));
          }
          for (const row of rows) {
            const { areaHa: rowAreaHa } = row;
            const alData = AmendmentLocationEntity.create({
              operationId,
              amendmentId: amendmentData.id,
              locationId: row.locationId,
              qty: row.qty,
              nKg: row.nKg,
              pKg: row.pKg,
              kKg: row.kKg,
              areaHa: rowAreaHa,
            });
            const valid = AmendmentLocationEntity.validate(alData); if (!valid.valid) throw new Error(valid.errors.join('; '));
            if ([alData.nKg, alData.pKg, alData.kKg, alData.qty].some(value => value !== null && !Number.isFinite(value))) throw new Error(t('manualEntry.invalidNumber'));
            allocations.push(alData);
          }

          runDurableWrite(executionKey, () => {
            if (createdBatch) add('manureBatches', createdBatch, ManureBatchEntity.validate, ManureBatchEntity.toSupabaseShape, 'manure_batches');
            add('amendments', amendmentData, AmendmentEntity.validate, AmendmentEntity.toSupabaseShape, 'amendments');
            for (const allocation of allocations) add('amendmentLocations', allocation, AmendmentLocationEntity.validate, AmendmentLocationEntity.toSupabaseShape, 'amendment_locations');
            if (useTxn) add('manureBatchTransactions', useTxn, ManureBatchTransactionEntity.validate, ManureBatchTransactionEntity.toSupabaseShape, 'manure_batch_transactions');
            return amendmentData.id;
          });
          committed = true;
          amendmentSheet.close();
        } catch (err) {
          statusEl.appendChild(el('span', {}, [err.message]));
        }
      },
    }, [t('action.save')]),
    el('button', {
      className: 'btn btn-outline',
      onClick: () => amendmentSheet.close(),
    }, [t('action.cancel')]),
  ]));

  amendmentSheet.open();
}
