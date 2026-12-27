/**
 * Migration 075 released. The live module is released by default (ceiling 76, held []),
 * so the default gate shows the Supplier field, sends supplier, and adds the Supplier column
 * on Reports #6 and #7. No mock forces the gate.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, isBatchSupplierReleased,
} from '../../src/data/schema-release.js';
import { resetForms, seed, fill, OP, FARM } from './manual-entry-helpers.js';
import { _reset, add, getAll, getById } from '../../src/data/store.js';
import * as Location from '../../src/entities/location.js';
import * as FeedType from '../../src/entities/feed-type.js';
import * as Batch from '../../src/entities/batch.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import { openBatchSheet } from '../../src/features/feed/batch-sheets.js';
import { renderStoredFeedInventoryReport } from '../../src/features/reports/stored-feed-inventory-report.js';
import { renderStoredFeedTraceReport } from '../../src/features/reports/stored-feed-trace-report.js';
import * as Csv from '../../src/utils/csv.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';

const OP_ID = '550e8400-e29b-41d4-a716-446655440000';
const FT_ID = '660e8400-e29b-41d4-a716-446655440000';
const REPORT_OP = '00000000-0000-0000-0000-0000000000aa';
const REPORT_FARM = '00000000-0000-0000-0000-0000000000bb';
const HAY = 'ft-hay';
const BARN = 'loc-barn';
const P1 = 'loc-p1';

beforeAll(() => setLocale('en', en));

describe('migration 075 released default gate', () => {
  it('is released by default at ceiling 76 with nothing held', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(76);
    expect(HELD_SCHEMA_VERSIONS).toEqual([77, 78]);
    expect(isBatchSupplierReleased()).toBe(true);
  });
});

describe('migration 075 released entity', () => {
  it('sends a trimmed supplier, and blank text becomes null', () => {
    const base = Batch.create({
      name: 'Batch 1', operationId: OP_ID, feedTypeId: FT_ID,
      quantity: 1, remaining: 1, unit: 'bale',
    });
    expect(Batch.toSupabaseShape({ ...base, supplier: '  Acme  ' }).supplier).toBe('Acme');
    expect(Batch.toSupabaseShape({ ...base, supplier: '   ' }).supplier).toBeNull();
    expect(Batch.toSupabaseShape({ ...base, supplier: '' }).supplier).toBeNull();
    expect(Batch.toSupabaseShape({ ...base, supplier: null }).supplier).toBeNull();
  });
});

describe('migration 075 released batch sheet', () => {
  beforeEach(() => {
    resetForms('metric');
    seed('locations', Location, { id: P1, farmId: FARM, name: 'North pasture', type: 'land', landUse: 'pasture', areaHectares: 2 });
    seed('locations', Location, { id: BARN, farmId: FARM, name: 'Hay barn', type: 'storage' });
    seed('feedTypes', FeedType, { id: HAY, name: 'Grass hay', category: 'hay', unit: 'bale', dmPct: 90 });
    for (const partial of [
      { name: 'padded', supplier: '  Acme Hay  ' },
      { name: 'exact', supplier: 'Acme Hay' },
      { name: 'lower', supplier: 'acme hay' },
      { name: 'beta', supplier: 'Beta Co' },
      { name: 'blank', supplier: '   ' },
      { name: 'none', supplier: null },
      { name: 'zeta', supplier: 'zeta mills' },
    ]) {
      const row = Batch.create({
        operationId: OP, feedTypeId: HAY, name: partial.name, quantity: 1, remaining: 1,
        unit: 'bale', source: 'purchase', supplier: partial.supplier,
      });
      row.supplier = partial.supplier;
      add('batches', row, Batch.validate, Batch.toSupabaseShape, 'batches');
    }
  });

  function mount(existing = null) {
    const wrap = document.createElement('div');
    wrap.id = 'batch-sheet-wrap';
    wrap.className = 'sheet-wrap';
    const panel = document.createElement('div');
    panel.id = 'batch-sheet-panel';
    panel.className = 'sheet-panel';
    wrap.appendChild(panel);
    document.body.appendChild(wrap);
    openBatchSheet(existing, OP);
    return panel;
  }

  function supplierControl(panel) {
    const source = panel.querySelector('[data-testid="batch-sheet-source"]');
    const supplier = panel.querySelector('[data-testid="batch-sheet-supplier"]');
    const wrap = panel.querySelector('[data-testid="batch-sheet-source-field-wrap"]');
    expect(supplier).not.toBeNull();
    expect(source.nextElementSibling.classList.contains('form-label')).toBe(true);
    expect(source.nextElementSibling.textContent).toContain('Supplier');
    expect(source.nextElementSibling.textContent).toContain('Optional');
    expect(source.nextElementSibling.nextElementSibling).toBe(supplier);
    expect(supplier.getAttribute('type')).toBe('text');
    expect(supplier.className).toContain('auth-input');
    expect(supplier.getAttribute('maxlength')).toBe('120');
    expect(supplier.getAttribute('autocomplete')).toBe('off');
    expect(supplier.getAttribute('list')).toBe('batch-sheet-supplier-list');
    expect(supplier.nextElementSibling.id).toBe('batch-sheet-supplier-list');
    expect(supplier.nextElementSibling.nextElementSibling).toBe(wrap);
    return supplier;
  }

  function choiceNames(panel) {
    return [...panel.querySelectorAll('#batch-sheet-supplier-list option')].map((option) => option.value);
  }

  function fillPurchase(panel, name) {
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-feed-type"]', HAY, 'change');
    panel.querySelector('[data-testid="batch-sheet-name"]').value = name;
    panel.querySelector('[data-testid="batch-sheet-quantity"]').value = '20';
    panel.querySelector('[data-testid="batch-sheet-unit"]').value = 'bale';
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-source"]', 'purchase', 'change');
    panel.querySelector('[data-testid="batch-location-item-' + BARN + '"]').click();
  }

  it('lists distinct trimmed supplier names on add, for purchase and harvest', () => {
    const panel = mount();
    const input = supplierControl(panel);
    expect(input.value).toBe('');
    expect(panel.querySelector('[data-testid="batch-sheet-source"]').value).toBe('purchase');
    const names = choiceNames(panel);
    expect(names).toHaveLength(4);
    expect(new Set(names)).toEqual(new Set(['Acme Hay', 'acme hay', 'Beta Co', 'zeta mills']));
    const resorted = [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    expect(names).toEqual(resorted);
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-source"]', 'harvest', 'change');
    expect(supplierControl(panel).isConnected).toBe(true);
    expect(panel.querySelector('[data-testid="batch-sheet-source-field-wrap"]').style.display).toBe('');
  });

  it('shows Supplier on edit for a purchase batch and for a harvest batch', () => {
    const purchase = Batch.create({
      id: 'b-edit', operationId: OP, feedTypeId: HAY, name: 'Old lot', source: 'purchase',
      quantity: 5, remaining: 5, unit: 'bale', supplier: 'Mill',
    });
    add('batches', purchase, Batch.validate, Batch.toSupabaseShape, 'batches');
    const purchasePanel = mount(getById('batches', 'b-edit'));
    const purchaseInput = supplierControl(purchasePanel);
    expect(purchasePanel.querySelector('[data-testid="batch-sheet-source"]').value).toBe('purchase');
    expect(purchaseInput.value).toBe('Mill');

    document.body.replaceChildren();
    const harvest = Batch.create({
      id: 'b-harvest-edit', operationId: OP, feedTypeId: HAY, name: 'Cut', source: 'harvest',
      quantity: 5, remaining: 5, unit: 'bale', supplier: 'Field Mill',
    });
    add('batches', harvest, Batch.validate, Batch.toSupabaseShape, 'batches');
    const harvestPanel = mount(getById('batches', 'b-harvest-edit'));
    expect(harvestPanel.querySelector('[data-testid="batch-sheet-source"]').value).toBe('harvest');
    expect(supplierControl(harvestPanel).value).toBe('Field Mill');
  });

  it('trims a purchase supplier, stores null when the field is blank, and trims a harvest supplier', () => {
    const panel = mount();
    fillPurchase(panel, 'Dec hay');
    panel.querySelector('[data-testid="batch-sheet-supplier"]').value = '  Acme Hay  ';
    panel.querySelector('[data-testid="batch-sheet-save"]').click();
    const bought = getAll('batches').find((row) => row.name === 'Dec hay');
    expect(bought.supplier).toBe('Acme Hay');
    expect(Batch.toSupabaseShape(bought).supplier).toBe('Acme Hay');

    document.body.replaceChildren();
    const blankPanel = mount();
    fillPurchase(blankPanel, 'Blank hay');
    blankPanel.querySelector('[data-testid="batch-sheet-supplier"]').value = '   ';
    blankPanel.querySelector('[data-testid="batch-sheet-save"]').click();
    const blank = getAll('batches').find((row) => row.name === 'Blank hay');
    expect(blank.supplier).toBeNull();
    expect(Batch.toSupabaseShape(blank).supplier).toBeNull();

    document.body.replaceChildren();
    const harvestPanel = mount();
    fillPurchase(harvestPanel, 'Cut hay');
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-source"]', 'harvest', 'change');
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-source-field"]', P1, 'change');
    harvestPanel.querySelector('[data-testid="batch-sheet-purchase-date"]').value = '2026-12-01';
    harvestPanel.querySelector('[data-testid="batch-sheet-supplier"]').value = '  Beta Co  ';
    harvestPanel.querySelector('[data-testid="batch-sheet-save"]').click();
    const cut = getAll('batches').find((row) => row.name === 'Cut hay');
    expect(cut.source).toBe('harvest');
    expect(cut.supplier).toBe('Beta Co');
    expect(Batch.toSupabaseShape(cut).supplier).toBe('Beta Co');
  });

  it('keeps a 120-character name and refuses 121 without saving', () => {
    const ok = 'a'.repeat(120);
    const panel = mount();
    fillPurchase(panel, 'Boundary hay');
    panel.querySelector('[data-testid="batch-sheet-supplier"]').value = ok;
    panel.querySelector('[data-testid="batch-sheet-save"]').click();
    expect(getAll('batches').find((row) => row.name === 'Boundary hay').supplier).toBe(ok);

    document.body.replaceChildren();
    const blocked = mount();
    fillPurchase(blocked, 'Too long hay');
    blocked.querySelector('[data-testid="batch-sheet-supplier"]').value = 'b'.repeat(121);
    blocked.querySelector('[data-testid="batch-sheet-save"]').click();
    expect(blocked.querySelector('[data-testid="batch-sheet-status"]').textContent)
      .toContain('Supplier name must be 120 characters or fewer.');
    expect(getAll('batches').some((row) => row.name === 'Too long hay')).toBe(false);
  });

  it('trims supplier on edit', () => {
    const existing = Batch.create({
      id: 'b-rename', operationId: OP, feedTypeId: HAY, name: 'Old lot', source: 'purchase',
      quantity: 5, remaining: 5, unit: 'bale', supplier: 'Mill',
    });
    add('batches', existing, Batch.validate, Batch.toSupabaseShape, 'batches');
    const panel = mount(getById('batches', 'b-rename'));
    panel.querySelector('[data-testid="batch-sheet-supplier"]').value = '  Kept Co  ';
    panel.querySelector('[data-testid="batch-sheet-save"]').click();
    const saved = getById('batches', 'b-rename');
    expect(saved.supplier).toBe('Kept Co');
    expect(Batch.toSupabaseShape(saved).supplier).toBe('Kept Co');
  });
});

describe('migration 075 released reports', () => {
  beforeEach(() => {
    _reset();
    localStorage.clear();
    document.body.replaceChildren();
    setLocale('en', en);
    add('operations', OperationEntity.create({
      id: REPORT_OP, name: 'Op', unitSystem: 'metric', timezone: 'UTC',
    }), OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
    add('farms', FarmEntity.create({ id: REPORT_FARM, operationId: REPORT_OP, name: 'Oak Hill' }),
      FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
    add('farmSettings', FarmSettingEntity.create({ farmId: REPORT_FARM, operationId: REPORT_OP }),
      FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
    add('batches', Batch.create({
      id: 'b-empty', operationId: REPORT_OP, feedTypeId: REPORT_FARM, name: 'Bought hay',
      source: 'purchase', quantity: 10, remaining: 4, unit: 'bale', purchaseDate: '2026-03-01',
    }), Batch.validate, Batch.toSupabaseShape, 'batches');
  });

  function headersOf(root) {
    return [...root.querySelectorAll('th')].map((th) => th.firstChild.textContent);
  }

  function csvHeader(root) {
    const spy = vi.spyOn(Csv, 'downloadCsv').mockImplementation(() => {});
    try {
      root.querySelector('[data-testid="reports-csv-export"]').click();
      const csvText = spy.mock.calls.at(-1)[1];
      return csvText.replace(/^\uFEFF/, '').split('\r\n')[0].split(',');
    } finally {
      spy.mockRestore();
    }
  }

  function mount(render, hash) {
    window.location.hash = hash;
    const root = document.createElement('main');
    document.body.appendChild(root);
    root.appendChild(render());
    return root;
  }

  function expectSupplierColumn(root) {
    const headers = headersOf(root);
    const sourceAt = headers.indexOf('Source');
    expect(sourceAt).toBeGreaterThanOrEqual(0);
    expect(headers[sourceAt + 1]).toBe('Supplier');
    const row = root.querySelector('tbody tr');
    expect(row.querySelectorAll('td')[sourceAt + 1].textContent).toBe('\u2014');
    const csvHeaders = csvHeader(root);
    expect(csvHeaders[csvHeaders.indexOf('Source') + 1]).toBe('Supplier');
  }

  it('Stored feed inventory shows Supplier after Source, an em dash when empty, and a CSV column', () => {
    expectSupplierColumn(mount(renderStoredFeedInventoryReport, '#/reports/storedFeedInventory'));
    const forcedOff = document.createElement('div');
    document.body.appendChild(forcedOff);
    forcedOff.appendChild(renderStoredFeedInventoryReport({ supplierReleased: false }));
    expect(headersOf(forcedOff)).not.toContain('Supplier');
  });

  it('Stored feed trace shows Supplier after Source, an em dash when empty, and a CSV column', () => {
    expectSupplierColumn(mount(renderStoredFeedTraceReport, '#/reports/storedFeedTrace'));
    const forcedOff = document.createElement('div');
    document.body.appendChild(forcedOff);
    forcedOff.appendChild(renderStoredFeedTraceReport({ supplierReleased: false }));
    expect(headersOf(forcedOff)).not.toContain('Supplier');
  });
});
