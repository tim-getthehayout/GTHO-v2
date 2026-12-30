/**
 * @file Boundary import PR 1 shared seam (brief
 * session_briefs/ONBOARDING_BOUNDARY_IMPORT_SCOPE_2026-12-29.md §7).
 * BOUNDARY_ACCEPT and boundary-import-rows.js exist only after the extraction,
 * so this file fails on the base commit and passes on the branch.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import { _reset, add, getAll, getById } from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as LocationEntity from '../../src/entities/location.js';
import { BOUNDARY_ACCEPT } from '../../src/utils/geo-import.js';
import {
  buildImportRows, choiceOptions, setRowChoice, applyImportRows,
} from '../../src/features/map/boundary-import-rows.js';

const OP = '00000000-0000-4000-8000-00000000c001';
const FARM = '00000000-0000-4000-8000-00000000c002';
const L = (n) => '00000000-0000-4000-8000-00000000c1' + String(n).padStart(2, '0');
const ring = (i) => { const x = -80 + i * 0.02; return [[x, 35], [x + 0.005, 35], [x + 0.005, 35.005], [x, 35.005], [x, 35]]; };
const poly = (i) => ({ type: 'Polygon', coordinates: [ring(i)] });

beforeEach(() => {
  _reset();
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }), FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  const mk = (n, name, over = {}) => add('locations', LocationEntity.create({
    id: L(n), operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture', ...over,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  mk(1, 'North 40', { geojson: poly(1) });
  mk(2, 'South 20');
  mk(3, 'Archived', { archived: true });
});
afterEach(() => { _reset(); });

describe('BOUNDARY_ACCEPT', () => {
  it('is the Map picker accept list, unchanged', () => {
    expect(BOUNDARY_ACCEPT).toBe('.geojson,.json,.kml,.kmz,application/geo+json,application/vnd.google-earth.kml+xml');
    const sheet = fs.readFileSync('src/features/map/import-sheet.js', 'utf8');
    expect(sheet).toContain('accept: BOUNDARY_ACCEPT');
    expect(sheet).not.toContain('.geojson,.json,.kml,.kmz');
  });
});

describe('boundary-import-rows', () => {
  it('buildImportRows matches like the Map review', () => {
    const rows = buildImportRows([
      { name: 'North 40', geojson: poly(5) },
      { name: 'South 20', geojson: poly(6) },
      { name: 'Archived', geojson: poly(7) },
    ], getAll('locations'));
    expect(rows.map((r) => [r.action, r.matchId])).toEqual([
      ['replace', L(1)], ['attach', L(2)], ['create', null],
    ]);
  });

  it('choiceOptions lists create, skip and active locations with the Map labels and selection', () => {
    const [replaceRow, attachRow, createRow] = buildImportRows([
      { name: 'North 40', geojson: poly(5) },
      { name: 'South 20', geojson: poly(6) },
      { name: 'New', geojson: poly(7) },
    ], getAll('locations'));
    const locs = getAll('locations');
    expect(choiceOptions(replaceRow, locs)).toEqual([
      { value: 'create', label: 'Create new location', selected: false },
      { value: 'skip', label: 'Skip', selected: false },
      { value: 'attach:' + L(1), label: 'Replace ring on North 40', selected: true },
      { value: 'attach:' + L(2), label: 'Attach to South 20', selected: false },
    ]);
    expect(choiceOptions(attachRow, locs).map((o) => [o.label, o.selected])).toEqual([
      ['Create new location', false], ['Skip', false], ['Attach to North 40', false], ['Attach to South 20', true],
    ]);
    expect(choiceOptions(createRow, locs).map((o) => o.selected)).toEqual([true, false, false, false]);
    setRowChoice(replaceRow, 'skip');
    expect(choiceOptions(replaceRow, locs).map((o) => o.selected)).toEqual([false, true, false, false]);
  });

  it('setRowChoice mirrors the Map select handler', () => {
    const row = { action: 'replace', matchId: L(1) };
    setRowChoice(row, 'attach:' + L(2));
    expect(row).toEqual({ action: 'attach', matchId: L(2) });
    setRowChoice(row, 'create');
    expect(row).toEqual({ action: 'create', matchId: null });
    setRowChoice(row, 'skip');
    expect(row).toEqual({ action: 'skip', matchId: null });
  });

  it('applyImportRows saves and returns counts without alerting or firing events', () => {
    const rows = buildImportRows([
      { name: 'North 40', geojson: poly(5) },
      { name: 'South 20', geojson: poly(6) },
      { name: 'New', geojson: poly(7) },
      { name: 'Skipped', geojson: poly(8) },
    ], getAll('locations'));
    setRowChoice(rows[3], 'skip');
    let events = 0;
    window.addEventListener('gtho-boundaries-imported', () => { events += 1; });
    expect(applyImportRows(rows)).toEqual({ created: 1, attached: 2 });
    expect(events).toBe(0);
    expect(getById('locations', L(1)).geojson).toEqual(poly(5));
    expect(getById('locations', L(2)).geojson).toEqual(poly(6));
    expect(getAll('locations').some((l) => l.name === 'New')).toBe(true);
    expect(getAll('locations').some((l) => l.name === 'Skipped')).toBe(false);
  });

  it('applyImportRows throws when a target location is missing, after earlier rows are written', () => {
    const rows = buildImportRows([{ name: 'New', geojson: poly(7) }, { name: 'South 20', geojson: poly(6) }], getAll('locations'));
    setRowChoice(rows[1], 'attach:00000000-0000-4000-8000-00000000dead');
    expect(() => applyImportRows(rows)).toThrow('Location not found');
    expect(getAll('locations').some((l) => l.name === 'New')).toBe(true);
  });
});
