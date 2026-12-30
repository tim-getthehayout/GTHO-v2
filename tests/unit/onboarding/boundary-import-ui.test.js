/**
 * @file Guided-setup in-chat boundary import UI and routing tests
 * (brief session_briefs/ONBOARDING_BOUNDARY_IMPORT_SCOPE_2026-12-29.md §2, §3, §6, §7, §8, §9;
 * Design #5312: pin exact acre and hectare values).
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { _reset, add, getAll, getById, remove } from '../../../src/data/store.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import * as OperationEntity from '../../../src/entities/operation.js';
import * as FarmEntity from '../../../src/entities/farm.js';
import * as LocationEntity from '../../../src/entities/location.js';
import { BOUNDARY_ACCEPT } from '../../../src/utils/geo-import.js';
import { SPREADSHEET_ACCEPT } from '../../../src/features/onboarding/client/upload-parse.js';
import { createUploadFlow } from '../../../src/features/onboarding/client/upload-ui.js';
import {
  isBoundaryFileName, handleBoundaryFile, MAX_BOUNDARY_BYTES, MAX_BOUNDARY_FIELDS,
} from '../../../src/features/onboarding/client/boundary-import-ui.js';

beforeAll(() => setLocale('en', enLocale));

const OP = '00000000-0000-4000-8000-00000000d001';
const FARM = '00000000-0000-4000-8000-00000000d002';
const L = (n) => '00000000-0000-4000-8000-00000000d1' + String(n).padStart(2, '0');

// Exact test square at 35°N: 0.005° × 0.005° -> 25.374 ha -> 62.7 ac (imperial) / 25.4 ha (metric).
const squareAt = (i) => {
  const x = -80 + i * 0.02;
  return {
    type: 'Polygon',
    coordinates: [[[x, 35], [x + 0.005, 35], [x + 0.005, 35.005], [x, 35.005], [x, 35]]],
  };
};

const fc = (features) => ({ type: 'FeatureCollection', features });
const feat = (name, geometry) => ({ type: 'Feature', properties: { name }, geometry });
const jsonFile = (name, obj) => new File([JSON.stringify(obj)], name, { type: 'application/geo+json' });

function seed(unitSystem = 'imperial') {
  _reset();
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  const mk = (n, name, over = {}) => add('locations', LocationEntity.create({
    id: L(n), operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture', ...over,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  mk(1, 'North 40', { geojson: squareAt(10), areaHectares: 4 });
  mk(2, 'South 20', { geojson: null, areaHectares: null });
  mk(3, 'East 10', { fieldCode: 'E10', geojson: null });
}

function makeFakeApi() {
  return {
    uploadNotice: vi.fn(async () => ({ ok: true })),
    uploadStart: vi.fn(async () => ({ file_id: 'f-1', upload_url: 'https://example.test/put' })),
    putRows: vi.fn(async () => ({ ok: true })),
    uploadDone: vi.fn(async () => ({ ok: true })),
    uploadDelete: vi.fn(async () => ({ ok: true })),
  };
}

function buildZipEntry(name, rawBytes, method = 8) {
  const nameBytes = new TextEncoder().encode(name);
  const payload = method === 8 ? new Uint8Array(deflateRawSync(rawBytes)) : rawBytes;
  const buf = new ArrayBuffer(30 + nameBytes.length + payload.length);
  const view = new DataView(buf);
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(8, method, true);
  view.setUint32(18, payload.length, true);
  view.setUint32(22, rawBytes.length, true);
  view.setUint16(26, nameBytes.length, true);
  new Uint8Array(buf, 30, nameBytes.length).set(nameBytes);
  new Uint8Array(buf, 30 + nameBytes.length, payload.length).set(payload);
  return buf;
}

let messages;
beforeEach(() => {
  seed('imperial');
  document.body.innerHTML = '';
  messages = document.createElement('div');
  document.body.appendChild(messages);
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('routing and accept list', () => {
  it('isBoundaryFileName recognizes geojson, json, kml, kmz (case-insensitive) and rejects spreadsheets', () => {
    expect(isBoundaryFileName('fields.geojson')).toBe(true);
    expect(isBoundaryFileName('FIELDS.KML')).toBe(true);
    expect(isBoundaryFileName('export.Kmz')).toBe(true);
    expect(isBoundaryFileName('map.json')).toBe(true);
    expect(isBoundaryFileName('herd.csv')).toBe(false);
    expect(isBoundaryFileName('herd.xlsx')).toBe(false);
    expect(isBoundaryFileName('')).toBe(false);
  });

  it('Add file chip accepts spreadsheets and boundary files; boundary files never show the upload notice or call upload APIs', async () => {
    const api = makeFakeApi();
    const afterUpload = vi.fn();
    const afterCard = vi.fn();
    const flow = createUploadFlow({
      operationId: OP,
      api,
      messages,
      noticeAccepted: false,
      afterUpload,
      afterCard,
      boundaryDeps: { refreshLocations: async () => {} },
    });
    const chip = flow.chip();
    const input = chip.querySelector('[data-testid="guided-upload-input"]');
    expect(input.accept).toBe(`${SPREADSHEET_ACCEPT},${BOUNDARY_ACCEPT}`);

    const file = jsonFile('fields.geojson', fc([feat('North 40', squareAt(0))]));
    const ok = await flow.sendFile(file);
    expect(ok).toBe(true);
    expect(messages.querySelector('[data-testid="guided-upload-notice"]')).toBeNull();
    expect(messages.querySelector('[data-testid="guided-boundary-card"]')).not.toBeNull();
    expect(api.uploadNotice).not.toHaveBeenCalled();
    expect(api.uploadStart).not.toHaveBeenCalled();
    expect(api.putRows).not.toHaveBeenCalled();
    expect(api.uploadDone).not.toHaveBeenCalled();
    expect(afterUpload).not.toHaveBeenCalled();
  });

  it('spreadsheets still take the unchanged upload path', async () => {
    const api = makeFakeApi();
    const afterUpload = vi.fn();
    const readFile = vi.fn(async () => ({
      label: 'herd.csv', header: ['tag'], rows: [['101']], needsSheet: false,
    }));
    const flow = createUploadFlow({
      operationId: OP,
      api,
      messages,
      noticeAccepted: true,
      afterUpload,
      readFile,
    });
    const csv = new File(['tag\n101\n'], 'herd.csv', { type: 'text/csv' });
    const ok = await flow.sendFile(csv);
    expect(ok).toBe(true);
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(api.uploadStart).toHaveBeenCalledTimes(1);
    expect(api.putRows).toHaveBeenCalledTimes(1);
    expect(api.uploadDone).toHaveBeenCalledTimes(1);
    expect(afterUpload).toHaveBeenCalledTimes(1);
    expect(messages.querySelector('[data-testid="guided-boundary-card"]')).toBeNull();
  });
});

describe('review card rendering, exact ac/ha values and choices', () => {
  it('pins exact acre values in imperial mode, pre-selects Replace outline, and updates summary/state on Skip', async () => {
    const file = jsonFile('fieldmargin.geojson', fc([
      feat('North 40', squareAt(0)),
      feat('South 20', squareAt(1)),
      feat('Creek Bottom', squareAt(2)),
    ]));
    await handleBoundaryFile(file, { messages, refreshLocations: async () => {} });

    const card = messages.querySelector('[data-testid="guided-boundary-card"]');
    expect(card).not.toBeNull();
    const details = [...card.querySelectorAll('[data-testid="guided-boundary-row-detail"]')].map((e) => e.textContent);
    expect(details).toEqual([
      '62.7 ac from file · matched North 40',
      '62.7 ac from file · matched South 20',
      '62.7 ac from file',
    ]);
    const states = [...card.querySelectorAll('[data-testid="guided-boundary-row-state"]')].map((e) => e.textContent);
    expect(states).toEqual(['↻ Replace outline', '+ Attach', '★ New paddock']);
    expect(card.querySelector('[data-testid="guided-boundary-summary"]').textContent).toBe(
      '3 fields: 1 attaches to an existing paddock, 1 replaces an existing outline, 1 new.',
    );

    const selects = [...card.querySelectorAll('[data-testid="guided-boundary-select"]')];
    expect(selects.map((s) => s.value)).toEqual(['attach:' + L(1), 'attach:' + L(2), 'create']);

    // Farmer changes Replace outline to Skip
    selects[0].value = 'skip';
    selects[0].dispatchEvent(new Event('change'));
    expect(card.querySelectorAll('[data-testid="guided-boundary-row-state"]')[0].textContent).toBe('× Skip');
    expect(card.querySelector('[data-testid="guided-boundary-summary"]').textContent).toBe(
      '3 fields: 1 attaches to an existing paddock, 1 new, 1 skipped.',
    );
  });

  it('pins exact hectare values in metric mode', async () => {
    seed('metric');
    const file = jsonFile('metric.geojson', fc([
      feat('North 40', squareAt(0)),
      feat('Creek Bottom', squareAt(2)),
    ]));
    await handleBoundaryFile(file, { messages, refreshLocations: async () => {} });

    const card = messages.querySelector('[data-testid="guided-boundary-card"]');
    const details = [...card.querySelectorAll('[data-testid="guided-boundary-row-detail"]')].map((e) => e.textContent);
    expect(details).toEqual([
      '25.4 ha from file · matched North 40',
      '25.4 ha from file',
    ]);
  });

  it('shows duplicate target note when two fields go to the same paddock', async () => {
    const file = jsonFile('dup.geojson', fc([
      feat('South 20', squareAt(0)),
      feat('south  20', squareAt(1)),
    ]));
    await handleBoundaryFile(file, { messages, refreshLocations: async () => {} });

    const card = messages.querySelector('[data-testid="guided-boundary-card"]');
    expect(card.querySelector('[data-testid="guided-boundary-duplicate-note"]').textContent).toBe(
      '⚠ Two fields in this file go to South 20; the last one will be kept.',
    );
    // Changing the second row to Skip clears the duplicate note
    const sel = card.querySelectorAll('[data-testid="guided-boundary-select"]')[1];
    sel.value = 'skip';
    sel.dispatchEvent(new Event('change'));
    expect(card.querySelector('[data-testid="guided-boundary-duplicate-note"]')).toBeNull();
  });
});

describe('refresh-before-match, caps, save, re-check and cancel', () => {
  it('refreshes locations before matching; shows offline note when refresh fails', async () => {
    const refreshed = vi.fn(async () => {
      add('locations', LocationEntity.create({
        id: L(9), operationId: OP, farmId: FARM, name: 'Just Saved', type: 'land', landUse: 'pasture',
      }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
    });
    const file = jsonFile('f.geojson', fc([feat('Just Saved', squareAt(0))]));
    await handleBoundaryFile(file, { messages, refreshLocations: refreshed });
    expect(refreshed).toHaveBeenCalledTimes(1);
    expect(messages.querySelector('[data-testid="guided-boundary-offline-note"]')).toBeNull();
    expect(messages.querySelector('[data-testid="guided-boundary-row-detail"]').textContent).toBe(
      '62.7 ac from file · matched Just Saved',
    );

    messages.innerHTML = '';
    await handleBoundaryFile(file, {
      messages,
      refreshLocations: async () => { throw new Error('offline'); },
    });
    expect(messages.querySelector('[data-testid="guided-boundary-offline-note"]').textContent).toBe(
      "⚠ Couldn't check for paddocks saved in this setup; check the matches before importing.",
    );
    expect(messages.querySelector('[data-testid="guided-boundary-card"]')).not.toBeNull();
  });

  it('enforces 10 MB file cap, 400-field cap, 50 MB KMZ cap, no-polygons and unreadable errors as chat notes', async () => {
    const big = new File(['x'], 'huge.geojson');
    Object.defineProperty(big, 'size', { value: MAX_BOUNDARY_BYTES + 1 });
    const parseSpy = vi.fn();
    expect(await handleBoundaryFile(big, { messages, parseFile: parseSpy })).toBe(false);
    expect(parseSpy).not.toHaveBeenCalled();
    expect(messages.querySelector('[data-testid="guided-note"]').textContent).toContain('10 MB');

    messages.innerHTML = '';
    const many = Array.from({ length: MAX_BOUNDARY_FIELDS + 1 }, (_, i) => ({ name: 'F' + i, geojson: squareAt(0) }));
    expect(await handleBoundaryFile(jsonFile('many.geojson', {}), {
      messages,
      parseFile: async () => many,
    })).toBe(false);
    expect(messages.querySelector('[data-testid="guided-note"]').textContent).toContain('401 fields');

    messages.innerHTML = '';
    const noPoly = jsonFile('pts.geojson', fc([{ type: 'Feature', properties: { name: 'P' }, geometry: { type: 'Point', coordinates: [-80, 35] } }]));
    expect(await handleBoundaryFile(noPoly, { messages, refreshLocations: async () => {} })).toBe(false);
    expect(messages.querySelector('[data-testid="guided-note"]').textContent).toBe(
      '⚠ No polygons found in that file. Export fields (not points or lines) from FieldMargin as KML or GeoJSON.',
    );

    messages.innerHTML = '';
    const bad = new File(['not valid'], 'bad.geojson');
    expect(await handleBoundaryFile(bad, { messages, refreshLocations: async () => {} })).toBe(false);
    expect(messages.querySelector('[data-testid="guided-note"]').textContent).toBe(
      '⚠ File is not GeoJSON or KML. Export from FieldMargin as KML or GeoJSON.',
    );

    // Oversized KMZ error note
    messages.innerHTML = '';
    const head = new TextEncoder().encode('<kml><Document><!--');
    const tail = new TextEncoder().encode('--></Document></kml>');
    const total = 51 * 1024 * 1024;
    const raw = new Uint8Array(total);
    raw.set(head, 0);
    raw.fill(0x20, head.length, total - tail.length);
    raw.set(tail, total - tail.length);
    const bomb = new File([buildZipEntry('doc.kml', raw, 8)], 'bomb.kmz');
    expect(await handleBoundaryFile(bomb, { messages, refreshLocations: async () => {} })).toBe(false);
    expect(messages.querySelector('[data-testid="guided-note"]').textContent).toBe(
      '⚠ That KMZ is too large to read here. Try exporting fewer fields or as GeoJSON.',
    );
  });

  it('Import selected saves through the store, fires event, shows result text, and starts after-Approve turn with "Field boundaries"', async () => {
    const afterCard = vi.fn();
    const events = [];
    window.addEventListener('gtho-boundaries-imported', () => events.push(1));

    const file = jsonFile('fields.geojson', fc([
      feat('North 40', squareAt(0)),
      feat('South 20', squareAt(1)),
      feat('New Field', squareAt(2)),
    ]));
    await handleBoundaryFile(file, { messages, afterCard, refreshLocations: async () => {} });

    const card = messages.querySelector('[data-testid="guided-boundary-card"]');
    card.querySelector('[data-testid="guided-boundary-import"]').click();
    await vi.waitFor(() => expect(card.dataset.state).toBe('imported'));

    expect(card.querySelector('[data-testid="guided-boundary-status"]').textContent).toBe(
      '✓ Imported 2 onto existing paddocks and created 1 new ones.',
    );
    expect(afterCard).toHaveBeenCalledWith('Field boundaries', 'approved');
    expect(events).toHaveLength(1);
    expect(getById('locations', L(1)).geojson).toEqual(squareAt(0));
    expect(getById('locations', L(2)).geojson).toEqual(squareAt(1));
    expect(getAll('locations').some((l) => l.name === 'New Field')).toBe(true);
  });

  it('re-checks targets at Import selected and skips missing paddocks with a plain message', async () => {
    const afterCard = vi.fn();
    const file = jsonFile('fields.geojson', fc([
      feat('South 20', squareAt(1)),
      feat('New Field', squareAt(2)),
    ]));
    await handleBoundaryFile(file, { messages, afterCard, refreshLocations: async () => {} });

    // South 20 disappears before Import selected
    remove('locations', L(2));

    const card = messages.querySelector('[data-testid="guided-boundary-card"]');
    card.querySelector('[data-testid="guided-boundary-import"]').click();
    await vi.waitFor(() => expect(card.dataset.state).toBe('imported'));

    expect(card.querySelector('[data-testid="guided-boundary-status"]').textContent).toBe(
      '✓ Imported 0 onto existing paddocks and created 1 new ones. ⚠ Skipped 1 because the paddock was no longer found (South 20).',
    );
    expect(afterCard).toHaveBeenCalledWith('Field boundaries', 'approved');
  });

  it('Cancel discards the card, saves nothing, and does not call afterCard', async () => {
    const before = JSON.stringify(getAll('locations'));
    const afterCard = vi.fn();
    const file = jsonFile('fields.geojson', fc([feat('New Field', squareAt(2))]));
    await handleBoundaryFile(file, { messages, afterCard, refreshLocations: async () => {} });

    messages.querySelector('[data-testid="guided-boundary-cancel"]').click();
    expect(messages.querySelector('[data-testid="guided-boundary-card"]')).toBeNull();
    expect(messages.querySelector('[data-testid="guided-note"]').textContent).toBe(
      'Boundary import cancelled. Nothing was saved.',
    );
    expect(JSON.stringify(getAll('locations'))).toBe(before);
    expect(afterCard).not.toHaveBeenCalled();
  });
});
