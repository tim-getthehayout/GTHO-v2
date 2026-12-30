/**
 * @file Characterization of the Map boundary importer (brief
 * session_briefs/ONBOARDING_BOUNDARY_IMPORT_SCOPE_2026-12-29.md §6, §9 PR 1).
 * Written against main before the shared seam extraction; must pass unchanged
 * after boundary-import-rows.js and BOUNDARY_ACCEPT are extracted. It only uses
 * the public entry points (parseBoundaryFile, matchImportedFeatures,
 * openBoundaryImportPicker, openImportReview) and the rendered sheet.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { _reset, add, getAll, getById, remove } from '../../src/data/store.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as LocationEntity from '../../src/entities/location.js';
import { parseBoundaryFile, matchImportedFeatures } from '../../src/utils/geo-import.js';
import { openBoundaryImportPicker, openImportReview } from '../../src/features/map/import-sheet.js';

const OP = '00000000-0000-4000-8000-00000000b001';
const FARM = '00000000-0000-4000-8000-00000000b002';
const L = (n) => '00000000-0000-4000-8000-00000000b1' + String(n).padStart(2, '0');

const ring = (i, d = 0.005) => {
  const x = -80 + i * 0.02;
  return [[x, 35], [x + d, 35], [x + d, 35 + d], [x, 35 + d], [x, 35]];
};
const poly = (i) => ({ type: 'Polygon', coordinates: [ring(i)] });
const fc = (features) => ({ type: 'FeatureCollection', features });
const feat = (properties, geometry) => ({ type: 'Feature', properties, geometry });
const file = (name, body) => new File([body], name, { type: 'application/octet-stream' });
const jsonFile = (name, obj) => file(name, JSON.stringify(obj));

function seed() {
  _reset();
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }), FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  const mk = (n, name, over = {}) => add('locations', LocationEntity.create({
    id: L(n), operationId: OP, farmId: FARM, name, type: 'land', landUse: 'pasture', ...over,
  }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  mk(1, 'North 40', { geojson: poly(1), areaHectares: 4 });          // has outline, area set
  mk(2, 'South 20', { geojson: null, areaHectares: null });           // no outline
  mk(3, 'East 10', { fieldCode: 'E10', geojson: null });              // matched by field code
  mk(4, 'Old Barn', { geojson: poly(4), archived: true });            // archived
  mk(5, 'West 5', { geojson: poly(5), areaHectares: null });          // outline, no area
}

let alerts;
beforeEach(() => {
  seed();
  document.body.innerHTML = '';
  alerts = [];
  vi.stubGlobal('alert', (m) => { alerts.push(String(m)); });
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('parser characterization', () => {
  it('GeoJSON points and lines are ignored silently', async () => {
    const out = await parseBoundaryFile(jsonFile('a.geojson', fc([
      feat({ name: 'P' }, { type: 'Point', coordinates: [-80, 35] }),
      feat({ name: 'MP' }, { type: 'MultiPoint', coordinates: [[-80, 35]] }),
      feat({ name: 'L' }, { type: 'LineString', coordinates: [[-80, 35], [-79.9, 35.1]] }),
      feat({ name: 'ML' }, { type: 'MultiLineString', coordinates: [[[-80, 35], [-79.9, 35.1]]] }),
      feat({ name: 'Keep' }, poly(0)),
    ])));
    expect(out.map((f) => f.name)).toEqual(['Keep']);
    const none = await parseBoundaryFile(jsonFile('b.geojson', fc([
      feat({ name: 'P' }, { type: 'Point', coordinates: [-80, 35] }),
    ])));
    expect(none).toEqual([]);
  });

  it('GeoJSON MultiPolygon is one field per part, numbered when more than one part', async () => {
    const out = await parseBoundaryFile(jsonFile('m.geojson', fc([
      feat({ name: 'Split' }, { type: 'MultiPolygon', coordinates: [[ring(0)], [ring(1)], [ring(2)]] }),
      feat({ name: 'Single' }, { type: 'MultiPolygon', coordinates: [[ring(3)]] }),
    ])));
    expect(out.map((f) => f.name)).toEqual(['Split 1', 'Split 2', 'Split 3', 'Single']);
  });

  it('GeoJSON GeometryCollection walks members, numbered', async () => {
    const out = await parseBoundaryFile(jsonFile('g.geojson', fc([
      feat({ name: 'Coll' }, { type: 'GeometryCollection', geometries: [poly(0), poly(1)] }),
    ])));
    expect(out.map((f) => f.name)).toEqual(['Coll 1', 'Coll 2']);
  });

  it('GeoJSON polygon with holes keeps only the outer ring', async () => {
    const hole = [[-79.999, 35.001], [-79.998, 35.001], [-79.998, 35.002], [-79.999, 35.001]];
    const out = await parseBoundaryFile(jsonFile('h.geojson', fc([
      feat({ name: 'Holed' }, { type: 'Polygon', coordinates: [ring(0), hole] }),
    ])));
    expect(out).toHaveLength(1);
    expect(out[0].geojson.coordinates).toHaveLength(1);
    expect(out[0].geojson.coordinates[0]).toEqual(ring(0));
  });

  it('unnamed GeoJSON fallbacks: "Field n" in a collection, "Imported n" otherwise', async () => {
    const coll = await parseBoundaryFile(jsonFile('u.geojson', fc([feat({}, poly(0)), feat(null, poly(1))])));
    expect(coll.map((f) => f.name)).toEqual(['Field 1', 'Field 2']);
    const bare = await parseBoundaryFile(jsonFile('v.geojson', poly(0)));
    expect(bare.map((f) => f.name)).toEqual(['Imported 1']);
  });

  it('duplicate names in the file are kept as separate rows', async () => {
    const out = await parseBoundaryFile(jsonFile('d.geojson', fc([
      feat({ name: 'North 40' }, poly(0)), feat({ name: 'north  40' }, poly(1)),
    ])));
    expect(out.map((f) => f.name)).toEqual(['North 40', 'north  40']);
  });

  const kmlCoords = (r) => r.map((p) => p.join(',')).join(' ');
  it('KML polygon with a hole: the hole becomes an extra outline "<name> 2"', async () => {
    const kml = '<kml><Document><Placemark><name>Holed</name><Polygon>'
      + '<outerBoundaryIs><LinearRing><coordinates>' + kmlCoords(ring(0)) + '</coordinates></LinearRing></outerBoundaryIs>'
      + '<innerBoundaryIs><LinearRing><coordinates>' + kmlCoords(ring(0, 0.002)) + '</coordinates></LinearRing></innerBoundaryIs>'
      + '</Polygon></Placemark></Document></kml>';
    const out = await parseBoundaryFile(file('h.kml', kml));
    expect(out.map((f) => f.name)).toEqual(['Holed 1', 'Holed 2']);
    expect(out.map((f) => f.source)).toEqual(['kml', 'kml']);
  });

  it('KML LineString with 3+ points becomes an outline; fewer points skipped; unnamed is "Imported n"', async () => {
    const kml = '<kml><Placemark><name>Line</name><LineString><coordinates>' + kmlCoords(ring(0).slice(0, 3)) + '</coordinates></LineString></Placemark>'
      + '<Placemark><name>Short</name><LineString><coordinates>-80,35 -79.9,35.1</coordinates></LineString></Placemark>'
      + '<Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>' + kmlCoords(ring(2)) + '</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>'
      + '</kml>';
    const out = await parseBoundaryFile(file('l.kml', kml));
    expect(out.map((f) => f.name)).toEqual(['Line', 'Imported 3']);
  });

  it('KML MultiGeometry: each coordinates node is an outline, numbered', async () => {
    const kml = '<kml><Placemark><name>Multi</name><MultiGeometry>'
      + '<Polygon><outerBoundaryIs><LinearRing><coordinates>' + kmlCoords(ring(0)) + '</coordinates></LinearRing></outerBoundaryIs></Polygon>'
      + '<Polygon><outerBoundaryIs><LinearRing><coordinates>' + kmlCoords(ring(1)) + '</coordinates></LinearRing></outerBoundaryIs></Polygon>'
      + '</MultiGeometry></Placemark></kml>';
    const out = await parseBoundaryFile(file('m.kml', kml));
    expect(out.map((f) => f.name)).toEqual(['Multi 1', 'Multi 2']);
  });

  it('unreadable files throw the existing message', async () => {
    await expect(parseBoundaryFile(file('x.geojson', 'not json'))).rejects.toThrow(
      'File is not GeoJSON or KML. Export from FieldMargin as KML or GeoJSON.');
  });
});

describe('matching characterization', () => {
  it('attach / replace / create, field code match, archived skipped, case and spacing ignored', () => {
    const rows = matchImportedFeatures([
      { name: 'south  20', geojson: poly(0) },
      { name: 'NORTH 40', geojson: poly(0) },
      { name: 'e10', geojson: poly(0) },
      { name: 'Old Barn', geojson: poly(0) },
      { name: 'Brand new', geojson: poly(0) },
    ], getAll('locations'));
    expect(rows.map((r) => [r.action, r.matchId, r.matchName])).toEqual([
      ['attach', L(2), 'South 20'],
      ['replace', L(1), 'North 40'],
      ['attach', L(3), 'East 10'],
      ['create', null, null],
      ['create', null, null],
    ]);
  });
});

function panel() { return document.getElementById('map-import-panel'); }
function cards() { return [...panel().querySelectorAll('select')].map((s) => s.parentElement); }
function cardInfo(card) {
  const divs = [...card.children].filter((c) => c.tagName === 'DIV').map((d) => d.textContent);
  const select = card.querySelector('select');
  return {
    name: divs[0],
    detail: divs[1],
    options: [...select.options].map((o) => [o.value, o.textContent]),
    selected: select.value,
  };
}
function button(label) { return [...panel().querySelectorAll('button')].find((b) => b.textContent === label); }
function choose(card, value) {
  const s = card.querySelector('select');
  s.value = value;
  s.dispatchEvent(new Event('change'));
}

const reviewFeatures = () => ([
  { name: 'North 40', geojson: poly(7), source: 'geojson' },
  { name: 'South 20', geojson: poly(8), source: 'geojson' },
  { name: 'West 5', geojson: poly(9), source: 'geojson' },
  { name: 'Brand new', geojson: poly(6), source: 'geojson' },
]);

describe('Map review sheet characterization', () => {
  it('picker input accepts the boundary types and reports no polygons / unreadable files with alerts', async () => {
    const clicks = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    openBoundaryImportPicker();
    const input = document.body.querySelector('input[type="file"]');
    expect(clicks).toHaveBeenCalledTimes(1);
    expect(input.accept).toBe('.geojson,.json,.kml,.kmz,application/geo+json,application/vnd.google-earth.kml+xml');
    Object.defineProperty(input, 'files', { value: [jsonFile('pts.geojson', fc([feat({ name: 'P' }, { type: 'Point', coordinates: [-80, 35] })]))] });
    await input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(alerts).toHaveLength(1));
    expect(alerts[0]).toBe('No polygons found in that file. Export fields (not points or lines) from FieldMargin as KML or GeoJSON.');
    expect(document.getElementById('map-import-wrap')).toBeNull();

    openBoundaryImportPicker();
    const input2 = document.body.querySelector('input[type="file"]');
    Object.defineProperty(input2, 'files', { value: [file('bad.geojson', 'nope')] });
    await input2.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(alerts).toHaveLength(2));
    expect(alerts[1]).toBe('File is not GeoJSON or KML. Export from FieldMargin as KML or GeoJSON.');
  });

  it('picker opens the review for a file with polygons', async () => {
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    openBoundaryImportPicker();
    const input = document.body.querySelector('input[type="file"]');
    Object.defineProperty(input, 'files', { value: [jsonFile('fields.geojson', fc([feat({ name: 'South 20' }, poly(8))]))] });
    await input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(panel()).not.toBeNull());
    expect(panel().textContent).toContain('fields.geojson · 1 polygon.');
    expect(document.getElementById('map-import-wrap').classList.contains('open')).toBe(true);
    expect(input.isConnected).toBe(false);
  });

  it('renders title, subtitle, one card per polygon with area, match words and the choice list', () => {
    openImportReview(reviewFeatures(), 'fields.geojson');
    const p = panel();
    expect(p.children[0].className).toBe('sheet-handle');
    expect(p.children[1].textContent).toBe('Import field boundaries');
    expect(p.children[2].textContent).toBe('fields.geojson · 4 polygons. Match by name or field code, or create a new location.');
    const info = cards().map(cardInfo);
    const active = [
      ['attach:' + L(1), 'Attach to North 40'],
      ['attach:' + L(2), 'Attach to South 20'],
      ['attach:' + L(3), 'Attach to East 10'],
      ['attach:' + L(5), 'Attach to West 5'],
    ];
    const base = [['create', 'Create new location'], ['skip', 'Skip'], ...active];
    expect(info.map((c) => c.name)).toEqual(['North 40', 'South 20', 'West 5', 'Brand new']);
    expect(info[0].detail).toMatch(/^\d+\.\d ac from file · matched North 40$/);
    expect(info[1].detail).toMatch(/^\d+\.\d ac from file · matched South 20$/);
    expect(info[3].detail).toMatch(/^\d+\.\d ac from file$/);
    // "Replace ring on" is used only for the row's own matched paddock when it has an outline.
    const optsFor = (replaceId) => base.map(([v, t]) => [v, v === 'attach:' + replaceId ? t.replace('Attach to ', 'Replace ring on ') : t]);
    expect(info[0].options).toEqual(optsFor(L(1)));
    expect(info[2].options).toEqual(optsFor(L(5)));
    expect(info[1].options).toEqual(base);
    expect(info[3].options).toEqual(base);
    expect(info.map((c) => c.selected)).toEqual(['attach:' + L(1), 'attach:' + L(2), 'attach:' + L(5), 'create']);
    expect(button('Cancel')).toBeTruthy();
    expect(button('Import selected')).toBeTruthy();
  });

  it('singular subtitle for one polygon and "File" when no name', () => {
    openImportReview([reviewFeatures()[3]], '');
    expect(panel().children[2].textContent).toBe('File · 1 polygon. Match by name or field code, or create a new location.');
  });

  it('Import selected creates, attaches and replaces through the store, alerts the counts and fires the event', () => {
    const events = [];
    window.addEventListener('gtho-boundaries-imported', () => events.push(1));
    openImportReview(reviewFeatures(), 'fields.geojson');
    button('Import selected').click();
    expect(alerts).toEqual(['Imported 3 onto existing locations and created 1 new ones.']);
    expect(events).toHaveLength(1);
    expect(document.getElementById('map-import-wrap').classList.contains('open')).toBe(false);
    expect(getById('locations', L(1)).geojson).toEqual(poly(7));
    expect(getById('locations', L(1)).areaHectares).toBe(4);
    expect(getById('locations', L(1)).mapSource).toBe('imported');
    expect(getById('locations', L(2)).geojson).toEqual(poly(8));
    expect(getById('locations', L(2)).areaHectares).toBeGreaterThan(0);
    expect(getById('locations', L(5)).geojson).toEqual(poly(9));
    expect(getById('locations', L(5)).areaHectares).toBeGreaterThan(0);
    const created = getAll('locations').filter((l) => l.name === 'Brand new');
    expect(created).toHaveLength(1);
    expect(created[0].geojson).toEqual(poly(6));
    expect(created[0].mapSource).toBe('imported');
    expect(created[0].type).toBe('land');
    expect(created[0].landUse).toBe('pasture');
  });

  it('changed choices: Skip writes nothing for that row; choosing another paddock attaches to it; matched row set to create makes a new one', () => {
    openImportReview(reviewFeatures(), 'fields.geojson');
    const cs = cards();
    choose(cs[0], 'skip');
    choose(cs[1], 'attach:' + L(3));
    choose(cs[2], 'create');
    button('Import selected').click();
    expect(alerts).toEqual(['Imported 1 onto existing locations and created 2 new ones.']);
    expect(getById('locations', L(1)).geojson).toEqual(poly(1));
    expect(getById('locations', L(3)).geojson).toEqual(poly(8));
    expect(getById('locations', L(5)).geojson).toEqual(poly(5));
    expect(getAll('locations').filter((l) => l.name === 'West 5')).toHaveLength(2);
  });

  it('duplicate names targeting the same paddock: the later row wins', () => {
    openImportReview([
      { name: 'South 20', geojson: poly(8) },
      { name: 'South 20', geojson: poly(9) },
    ], 'dup.geojson');
    button('Import selected').click();
    expect(alerts).toEqual(['Imported 2 onto existing locations and created 0 new ones.']);
    expect(getById('locations', L(2)).geojson).toEqual(poly(9));
  });

  it('Cancel closes the sheet and saves nothing', () => {
    const before = JSON.stringify(getAll('locations'));
    openImportReview(reviewFeatures(), 'fields.geojson');
    button('Cancel').click();
    expect(document.getElementById('map-import-wrap').classList.contains('open')).toBe(false);
    expect(JSON.stringify(getAll('locations'))).toBe(before);
    expect(alerts).toEqual([]);
  });

  it('a failing save shows the error in the sheet status line and keeps the sheet open', () => {
    openImportReview([{ name: 'South 20', geojson: poly(8) }], 'x.geojson');
    // The target paddock disappears between review and save.

    remove('locations', L(2));
    button('Import selected').click();
    expect(panel().querySelector('.auth-error').textContent).toBe('Location not found');
    expect(document.getElementById('map-import-wrap').classList.contains('open')).toBe(true);
    expect(alerts).toEqual([]);
  });
});
