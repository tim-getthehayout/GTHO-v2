/**
 * Migration 075 explicit held proof. Schema 76 is released by default (ceiling 76, held []).
 * This file forces the supplier gate to an EXPLICIT held pair (ceiling 75, held [75]) and checks
 * that Supplier stays off the batch sheet, the sync payload, and Reports #6 and #7.
 * Default arguments of isBatchSupplierReleased() read the module's own bindings, which a vi.mock
 * spread does not change, so the mocked gate evaluates the real function with the explicit pair.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

vi.mock('../../src/data/schema-release.js', async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    isBatchSupplierReleased: (...args) => (args.length === 0
      ? actual.isBatchSupplierReleased(75, [75])
      : actual.isBatchSupplierReleased(...args)),
  };
});
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, isBatchSupplierReleased,
} from '../../src/data/schema-release.js';
import { create, toSupabaseShape, fromSupabaseShape } from '../../src/entities/batch.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { serverHasStagedColumns } from '../../src/data/backup-import.js';
import { resetForms, seed, fill, OP, FARM, queueSpy } from './manual-entry-helpers.js';
import { _reset, add, getAll } from '../../src/data/store.js';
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

beforeAll(() => setLocale('en', en));

describe('migration 075 explicit held [75] gate', () => {
  it('is released only when the ceiling is at least 75 and 75 is not held', () => {
    // Default compiled state: released.
    expect(RELEASED_SCHEMA_VERSION).toBe(76);
    expect(HELD_SCHEMA_VERSIONS).toEqual([77, 78]);
    expect(isBatchSupplierReleased(RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS)).toBe(true);
    expect(isBatchSupplierReleased(75, [])).toBe(true);
    // Explicit held pair: not released (the gate this file forces on the sheet, payload, and reports).
    expect(isBatchSupplierReleased()).toBe(false);
    expect(isBatchSupplierReleased(74, [75])).toBe(false);
    expect(isBatchSupplierReleased(75, [75])).toBe(false);
    expect(STAGED_COLUMNS[75]).toEqual({ batches: ['supplier'] });
  });

  it('does not send supplier with an explicit held [75], and reads a missing column as null', () => {
    const record = create({
      name: 'Batch 1', operationId: OP_ID, feedTypeId: FT_ID,
      quantity: 10, remaining: 10, unit: 'bale', supplier: 'Acme',
    });
    expect(record.supplier).toBe('Acme');
    expect(toSupabaseShape(record)).not.toHaveProperty('supplier');
    expect(fromSupabaseShape({ id: 'row' }).supplier).toBeNull();
    expect(fromSupabaseShape({ supplier: '  Acme ' }).supplier).toBe('Acme');
    expect(fromSupabaseShape({ supplier: '' }).supplier).toBeNull();
  });
});

describe('migration 075 explicit held [75] batch sheet', () => {
  beforeEach(() => {
    resetForms('metric');
    seed('locations', Location, { id: BARN, farmId: FARM, name: 'Hay barn', type: 'storage' });
    seed('feedTypes', FeedType, { id: HAY, name: 'Grass hay', category: 'hay', unit: 'bale' });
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

  it('renders no Supplier field on add, and the saved payload has no supplier key', () => {
    const panel = mount();
    expect(panel.querySelector('[data-testid="batch-sheet-supplier"]')).toBeNull();
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-source"]', 'harvest', 'change');
    expect(panel.querySelector('[data-testid="batch-sheet-supplier"]')).toBeNull();
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-source"]', 'purchase', 'change');
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-feed-type"]', HAY, 'change');
    panel.querySelector('[data-testid="batch-sheet-name"]').value = 'Dec hay';
    panel.querySelector('[data-testid="batch-sheet-quantity"]').value = '20';
    panel.querySelector('[data-testid="batch-sheet-unit"]').value = 'bale';
    const queued = queueSpy();
    panel.querySelector('[data-testid="batch-location-item-' + BARN + '"]').click();
    panel.querySelector('[data-testid="batch-sheet-save"]').click();
    const saved = getAll('batches').find((row) => row.name === 'Dec hay');
    expect(saved).toBeTruthy();
    expect(saved.supplier).toBeNull();
    const sent = queued('batches').find((row) => row.name === 'Dec hay');
    expect(sent).toBeTruthy();
    expect(sent).not.toHaveProperty('supplier');
  });
});

describe('migration 075 explicit held [75] reports', () => {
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

  it('Stored feed inventory shows no Supplier header or CSV column', () => {
    const root = mount(renderStoredFeedInventoryReport, '#/reports/storedFeedInventory');
    const headers = headersOf(root);
    expect(headers).toContain('Source');
    expect(headers).not.toContain('Supplier');
    expect(csvHeader(root)).not.toContain('Supplier');
  });

  it('Stored feed trace shows no Supplier header or CSV column', () => {
    const root = mount(renderStoredFeedTraceReport, '#/reports/storedFeedTrace');
    const headers = headersOf(root);
    expect(headers).toContain('Source');
    expect(headers).not.toContain('Supplier');
    expect(csvHeader(root)).not.toContain('Supplier');
  });
});

describe('migration 075 backup and restore proof', () => {
  it('fills a missing supplier with null and keeps one that is already set', () => {
    const backup = {
      schema_version: 74,
      tables: {
        batches: [{ id: 'a' }, { id: 'b', supplier: 'Kept Co' }],
        operations: [{ id: 'op', schema_version: 74 }],
      },
    };
    const out = BACKUP_MIGRATIONS[74](backup);
    expect(out.tables.batches[0].supplier).toBeNull();
    expect(out.tables.batches[1].supplier).toBe('Kept Co');
    expect(out.schema_version).toBe(75);
    expect(out.tables.operations[0].schema_version).toBe(75);
  });

  it('proves batches.supplier before a version-75 restore, and refuses a missing column', async () => {
    const seen = [];
    const from = vi.fn((table) => ({
      select: (columns) => ({
        limit: () => {
          seen.push([table, columns]);
          return Promise.resolve({ data: [], error: null });
        },
      }),
    }));
    expect(await serverHasStagedColumns(75, { from })).toBe(true);
    expect(seen).toContainEqual(['batches', 'supplier']);

    const failing = () => ({
      select: (columns) => ({
        limit: () => Promise.resolve(
          columns === 'supplier'
            ? { data: null, error: { code: '42703' } }
            : { data: [], error: null },
        ),
      }),
    });
    expect(await serverHasStagedColumns(75, { from: failing })).toBe(false);
  });
});

describe('migration 075 SQL file', () => {
  const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/075_batch_supplier.sql'), 'utf8');
  const code = sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');

  it('adds the nullable supplier column, the length check, and the stamp', () => {
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS supplier text NULL');
    expect(sql).toContain('batches_supplier_check');
    expect(sql).toContain('length(btrim(supplier)) > 0');
    expect(sql).toContain('char_length(supplier) <= 120');
    expect(sql).toContain('COMMENT ON COLUMN public.batches.supplier');
    expect(sql).toContain('UPDATE public.operations SET schema_version = 75 WHERE schema_version < 75');
    expect(sql).toContain("FILE ONLY until Tim's apply card with a verified backup");
  });

  it('does not change policy, grant, index, trigger, or function', () => {
    const upper = code.toUpperCase();
    for (const banned of ['POLICY', 'GRANT', 'REVOKE', 'CREATE INDEX', 'TRIGGER', 'FUNCTION']) {
      expect(upper.includes(banned), banned).toBe(false);
    }
  });
});
