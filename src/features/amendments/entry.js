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
import { quantityToKg, unitKgFactor, splitAreaHa, splitProductAmendment } from './unit-kg.js';
import { openProductSheet, renderAmendmentRefSheetMarkups } from './reference-tables.js';
import { openManureBatchSheet } from './manure.js';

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
 * every field shows "—"; null on some fields adds " (partial)". Manure rows always show "—" (A9).
 */
function amendmentNpkText(amendment, amendLocs) {
  const imperial = getUnitSystem() === 'imperial';
  const parts = {};
  let partial = false;
  let anyValue = false;
  for (const key of ['nKg', 'pKg', 'kKg']) {
    const values = amendment.sourceType === 'manure' ? [] : amendLocs.map(al => al[key]).filter(v => v != null && Number.isFinite(Number(v)));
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
      sourcePickerEl.appendChild(el('label', { className: 'form-label' }, [t('amendment.manureBatch')]));
      manureBatchSelect = el('select', {
        className: 'auth-select', 'data-testid': 'amendment-manure-batch',
      }, [
        el('option', { value: '' }, ['—']),
        ...manureBatches.map(b => el('option', { value: b.id }, [b.label])),
      ]);
      if (pickedManureBatchId) manureBatchSelect.value = pickedManureBatchId;
      manureBatchSelect.addEventListener('change', () => {
        pickedManureBatchId = manureBatchSelect.value || null;
        updateNpkPreview();
      });
      sourcePickerEl.appendChild(manureBatchSelect);
      if (!manureBatches.length) sourcePickerEl.appendChild(addOneRow('amendment.noManureBatches', 'amendment-add-manure-batch', openAddManureBatch));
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

  // Quantity + unit
  panel.appendChild(el('label', { className: 'form-label' }, [t('amendment.quantity')]));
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
    const product = sourceState.value === 'product';
    unitHintEl.textContent = product && name.trim().toLowerCase() === 'ton' ? t('amendment.tonHint') : '';
    const needsKg = product && Boolean(unitSelect.value) && unitKgFactor(name) == null;
    kgPerUnitWrap.style.display = needsKg ? '' : 'none';
    kgPerUnitLabel.textContent = needsKg ? t('amendment.kgPerUnit', { unit: name }) : '';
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
  unitSelect.addEventListener('change', () => { updateUnitExtras(); updateNpkPreview(); });

  function updateRate() {
    clear(rateEl);
    clear(splitNoteEl);
    if (sourceState.value !== 'product') return;
    const qty = parseFloat(qtyInput.value);
    const chosen = [...selectedLocations].map(id => getById('locations', id)).filter(Boolean);
    if (!Number.isFinite(qty) || qty <= 0 || !unitSelect.value || !chosen.length) return;
    const withArea = chosen.filter(l => splitAreaHa(l) != null);
    if (!withArea.length) {
      rateEl.appendChild(el('span', {}, [t('amendment.rateNoArea')]));
      splitNoteEl.appendChild(el('span', {}, [t('amendment.splitEvenly')]));
      return;
    }
    if (withArea.length < chosen.length) {
      rateEl.appendChild(el('span', {}, [t('amendment.areaMissing', { names: chosen.filter(l => splitAreaHa(l) == null).map(l => l.name).join(', ') })]));
      return;
    }
    // Quantity in the unit entered, per acre or hectare in the farm unit, 1 decimal.
    const totalHa = withArea.reduce((sum, l) => sum + splitAreaHa(l), 0);
    const rate = formatPerArea(qty / totalHa, 'count', { decimals: 1, unitInHeader: true });
    rateEl.appendChild(el('span', {}, [t('amendment.rateLine', { rate, unit: selectedUnitName(), area: shortUnit('area') })]));
  }

  function updateNpkPreview() {
    clear(npkPreviewEl);
    clear(npkWarningEl);
    updateRate();
    const prod = sourceState.value === 'product' && productSelect?.value ? inputProducts.find(p => p.id === productSelect.value) : null;
    if (prod && prod.nPct == null && prod.pPct == null && prod.kPct == null) npkWarningEl.appendChild(el('span', {}, [t('amendment.noNpkWarning')]));
    const qty = parseFloat(qtyInput.value);
    if (!Number.isFinite(qty) || qty <= 0) {
      npkPreviewEl.appendChild(el('span', {}, [t('amendment.npkPreviewEmpty')]));
      return;
    }
    // OI-0278 S4 row 44: NPK preview in the farm unit.
    const npkLine = (qty, nPct, pPct, kPct) => {
      const npk = pct => (pct != null ? formatMeasure((pct / 100) * qty, 'npk', { decimals: 2 }) : '—');
      npkPreviewEl.appendChild(el('span', {}, [`N: ${npk(nPct)}  P: ${npk(pPct)}  K: ${npk(kPct)}`]));
    };
    if (sourceState.value === 'product') {
      // OI-0344a A10: the same kg helper as Save, so lb, ton and kg-per-unit entries preview too.
      const conv = unitSelect.value ? quantityToKg(qty, selectedUnitName(), parseFloat(kgPerUnitInput.value)) : { needsKgPerUnit: true };
      if (!prod || conv.needsKgPerUnit || (prod.nPct == null && prod.pPct == null && prod.kPct == null)) {
        npkPreviewEl.appendChild(el('span', {}, [t('amendment.npkPreviewNoData')]));
        return;
      }
      npkLine(conv.kg, prod.nPct, prod.pPct, prod.kPct);
      return;
    }
    // Manure (unchanged, OI-0344a A9): a label-only unit has no conversion metadata, so never assume bags/litres are kg.
    if (getById('inputProductUnits', unitSelect.value)?.name !== 'kg') { npkPreviewEl.appendChild(el('span', {}, [t('amendment.npkPreviewNoData')])); return; }
    let nPct = null, pPct = null, kPct = null;
    if (manureBatchSelect && manureBatchSelect.value) {
      const batch = manureBatches.find(b => b.id === manureBatchSelect.value);
      if (batch) {
        // For manure, nKg/pKg/kKg are per-batch totals; we show ratios if volume is set
        if (batch.estimatedVolumeKg && batch.estimatedVolumeKg > 0) {
          nPct = batch.nKg != null ? (batch.nKg / batch.estimatedVolumeKg) * 100 : null;
          pPct = batch.pKg != null ? (batch.pKg / batch.estimatedVolumeKg) * 100 : null;
          kPct = batch.kKg != null ? (batch.kKg / batch.estimatedVolumeKg) * 100 : null;
        }
      }
    }
    if (nPct == null && pPct == null && kPct == null) {
      npkPreviewEl.appendChild(el('span', {}, [t('amendment.npkPreviewNoData')]));
      return;
    }
    npkLine(qty, nPct, pPct, kPct);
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
          const qty = optionalFormNumber(qtyInput.value), cost = optionalFormNumber(costInput.value);
          if (qty === null || qty <= 0 || (cost !== null && cost < 0)) throw new Error(t('manualEntry.invalidNumber'));
          const product = getById('inputProducts', productSelect?.value), manure = getById('manureBatches', manureBatchSelect?.value);
          const unit = getById('inputProductUnits', unitSelect.value);
          if (!unit || unit.archived || (sourceState.value === 'product' ? !product || product.archived : !manure || manure.operationId !== operationId)) throw new Error(t('manualEntry.invalidReference'));
          if (spreaderSelect.value && !getById('spreaders', spreaderSelect.value)) throw new Error(t('manualEntry.invalidReference'));
          if (!selectedLocations.size || [...selectedLocations].some(id => { const loc = getById('locations', id); return !loc || loc.archived || loc.type !== 'land' || loc.operationId !== operationId; })) throw new Error(t('manualEntry.invalidReference'));

          // OI-0344a A3 / A4: Product amounts convert to kg by unit and split over the fields by area,
          // through the same helper the preview uses. Manure keeps today's even split (A9).
          let notes = notesInput.value.trim() || null;
          let productRows = null;
          if (sourceState.value === 'product') {
            const conv = quantityToKg(qty, unit.name, parseFloat(kgPerUnitInput.value));
            if (conv.needsKgPerUnit) throw new Error(t('amendment.kgPerUnitRequired', { unit: unit.name }));
            const split = splitProductAmendment({
              quantity: qty, totalKg: conv.kg, product, locations: [...selectedLocations].map(id => getById('locations', id)),
            });
            if (split.missingArea) throw new Error(t('amendment.areaMissing', { names: split.missingArea.join(', ') }));
            productRows = split.rows;
            if (conv.typed) notes = [notes, t('amendment.kgPerUnitNote', { unit: unit.name, kg: String(conv.factor) })].filter(Boolean).join(' · ');
          }

          const amendmentData = AmendmentEntity.create({
            operationId,
            appliedAt: new Date(dateInput.value + 'T12:00:00Z').toISOString(),
            sourceType: sourceState.value,
            inputProductId: sourceState.value === 'product' && productSelect?.value ? productSelect.value : null,
            manureBatchId: sourceState.value === 'manure' && manureBatchSelect?.value ? manureBatchSelect.value : null,
            spreaderId: spreaderSelect.value || null,
            totalQty: qty,
            qtyUnitId: unitSelect.value || null,
            costOverride: cost,
            notes,
          });

          const allocations = [];
          const valid = AmendmentEntity.validate(amendmentData); if (!valid.valid) throw new Error(valid.errors.join('; '));

          // Create amendment_location records: Product by area share (above), manure split evenly with no N/P/K.
          const locationArr = [...selectedLocations];
          const rows = productRows ?? locationArr.map(locationId => {
            const loc = getById('locations', locationId);
            return { locationId, qty: qty / locationArr.length, nKg: null, pKg: null, kKg: null, areaHa: loc?.areaHectares ?? loc?.areaHa ?? null };
          });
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
            add('amendments', amendmentData, AmendmentEntity.validate, AmendmentEntity.toSupabaseShape, 'amendments');
            for (const allocation of allocations) add('amendmentLocations', allocation, AmendmentLocationEntity.validate, AmendmentLocationEntity.toSupabaseShape, 'amendment_locations');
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
