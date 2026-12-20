/**
 * @file OI-0344a §7 / §13.4 (brief design-scratch/OI-0344_NET_NUTRIENT_FLOW_2026-12-14.md, rev 4): Record
 * amendment: name, add-one product / manure batch, kg conversion by unit, area split, default unit, no-NPK
 * warning, rate line, list-row N · P · K and date, field filter; manure branch unchanged. Seeded store only.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resetForms, seed, fill, button, OP, FARM } from './manual-entry-helpers.js';
import { getAll } from '../../src/data/store.js';
import { UNIT_STANDARDS } from '../../src/utils/unit-standards.js';
import * as Location from '../../src/entities/location.js';
import * as Product from '../../src/entities/input-product.js';
import * as Category from '../../src/entities/input-product-category.js';
import * as Unit from '../../src/entities/input-product-unit.js';
import * as Manure from '../../src/entities/manure-batch.js';
import * as Amendment from '../../src/entities/amendment.js';
import * as AmendmentLocation from '../../src/entities/amendment-location.js';
import { openAmendmentSheet, renderAmendmentsScreen } from '../../src/features/amendments/entry.js';
import { UNIT_KG, unitKgFactor, quantityToKg, splitProductAmendment } from '../../src/features/amendments/unit-kg.js';
import en from '../../src/i18n/locales/en.json';

const U = name => UNIT_STANDARDS.find(r => r.table === 'input_product_units' && r.name === name).id;
const KG = U('kg'), LB = U('lb'), TON = U('ton'), BAG = U('bag'), GAL = U('gallon');
const P1 = 'f-p1', P2 = 'f-p2', NA1 = 'f-na1', NA2 = 'f-na2';
const NPK10 = 'pr-101010', UREA = 'pr-urea', LIME = 'pr-lime', BAGP = 'pr-bag', NOUNIT = 'pr-nounit';
const flush = async () => { for (let i = 0; i < 4; i += 1) await Promise.resolve(); };

function seedBase(units = 'metric', { products = true, manure = false } = {}) {
  resetForms(units);
  for (const [id, name] of [[KG, 'kg'], [LB, 'lb'], [TON, 'ton'], [BAG, 'bag'], [GAL, 'gallon']]) seed('inputProductUnits', Unit, { id, name });
  seed('inputProductCategories', Category, { id: 'cat-fert', name: 'Fertilizer' });
  seed('locations', Location, { id: P1, farmId: FARM, name: 'North pasture', type: 'land', landUse: 'pasture', areaHectares: 2, fieldCode: 'N1' });
  seed('locations', Location, { id: P2, farmId: FARM, name: 'South pasture', type: 'land', landUse: 'pasture', areaHectares: 6 });
  seed('locations', Location, { id: NA1, farmId: FARM, name: 'Back lot', type: 'land' });
  seed('locations', Location, { id: NA2, farmId: FARM, name: 'Side lot', type: 'land' });
  if (products) {
    seed('inputProducts', Product, { id: NPK10, name: '10-10-10', categoryId: 'cat-fert', nPct: 10, pPct: 4.37, kPct: 8.33, unitId: LB });
    seed('inputProducts', Product, { id: UREA, name: 'Urea', categoryId: 'cat-fert', nPct: 46, pPct: 0, kPct: 0, unitId: TON });
    seed('inputProducts', Product, { id: LIME, name: 'Lime', categoryId: 'cat-fert', unitId: TON });
    seed('inputProducts', Product, { id: BAGP, name: 'Bag product', categoryId: 'cat-fert', nPct: 20, unitId: BAG });
    seed('inputProducts', Product, { id: NOUNIT, name: 'Loose blend', categoryId: 'cat-fert', nPct: 5 });
  }
  if (manure) seed('manureBatches', Manure, { id: 'mb-1', label: 'Barn pack', nKg: 50, estimatedVolumeKg: 1000 });
}
let panel;
const open = () => { openAmendmentSheet(null, OP); panel = document.getElementById('amendment-sheet-panel'); };
const tq = id => panel.querySelector('[data-testid="' + id + '"]');
const pick = (product, qty, unit, fields) => {
  fill(panel, '[data-testid="amendment-date"]', '2026-11-20');
  if (product) fill(panel, '[data-testid="amendment-product"]', product, 'change');
  if (unit) fill(panel, '[data-testid="amendment-unit"]', unit, 'change');
  fill(panel, '[data-testid="amendment-qty"]', String(qty));
  for (const f of fields) tq('amendment-loc-' + f).click();
};
const save = () => tq('amendment-save').click();
const status = () => tq('amendment-status').textContent;
const locRows = () => getAll('amendmentLocations');
const byLoc = id => locRows().find(r => r.locationId === id);

describe('OI-0344a unit helper (T10)', () => {
  it('kg, lb, ton, case and spaces, bag with and without kg per unit', () => {
    expect(UNIT_KG).toEqual({ kg: 1, lb: 0.45359237, ton: 907.18474 });
    expect(quantityToKg(10, 'kg')).toEqual({ kg: 10, factor: 1, typed: false });
    expect(quantityToKg(1000, 'lb').kg).toBeCloseTo(453.59237, 8);
    expect(quantityToKg(1, 'ton').kg).toBeCloseTo(907.18474, 8);
    expect(quantityToKg(1000, ' LB ').kg).toBeCloseTo(453.59237, 8);
    expect(unitKgFactor('Ton')).toBe(907.18474);
    expect(quantityToKg(2, 'bag', 22.68)).toEqual({ kg: 45.36, factor: 22.68, typed: true });
    expect(quantityToKg(2, 'bag')).toEqual({ needsKgPerUnit: true });
    expect(quantityToKg(2, 'bag', 0)).toEqual({ needsKgPerUnit: true });
    expect(quantityToKg(2, 'gallon', null)).toEqual({ needsKgPerUnit: true });
  });
  it('split helper: area shares, missing areas, even split', () => {
    const out = splitProductAmendment({ quantity: 100, totalKg: 100, product: { nPct: 10, pPct: null, kPct: 8 }, locations: [{ id: 'a', name: 'A', areaHectares: 2 }, { id: 'b', name: 'B', areaHectares: 6 }] });
    expect(out.rows.map(r => r.share)).toEqual([0.25, 0.75]);
    expect(out.rows[0]).toMatchObject({ qty: 25, nKg: 2.5, pKg: null });
    expect(splitProductAmendment({ quantity: 1, totalKg: 1, product: {}, locations: [{ id: 'a', name: 'A', areaHectares: 2 }, { id: 'b', name: 'B' }] })).toEqual({ missingArea: ['B'] });
    expect(splitProductAmendment({ quantity: 4, totalKg: 4, product: {}, locations: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', areaHectares: 0 }] }).evenSplit).toBe(true);
  });
});

describe('OI-0344a Record amendment sheet', () => {
  beforeEach(() => seedBase());

  it('T11 100 kg of 10 / 4.37 / 8.33 on one field stores 10, 4.37, 8.33 kg', () => {
    open();
    pick(NPK10, 100, KG, [P1]);
    save();
    expect(status()).toBe('');
    const r = byLoc(P1);
    expect(r.qty).toBe(100);
    expect(r.nKg).toBeCloseTo(10, 9);
    expect(r.pKg).toBeCloseTo(4.37, 9);
    expect(r.kKg).toBeCloseTo(8.33, 9);
    expect(r.areaHa).toBe(2);
  });

  it('T12 1,000 lb of 10 % N stores 45.359 kg N; 1 ton of Urea stores 907.18474 × 46 %', () => {
    open();
    pick(NPK10, 1000, LB, [P1]);
    save();
    expect(byLoc(P1).nKg).toBeCloseTo(45.359237, 6);
    seedBase();
    open();
    pick(UREA, 1, TON, [P1]);
    save();
    expect(byLoc(P1).nKg).toBeCloseTo(907.18474 * 0.46, 6);
    expect(byLoc(P1).pKg).toBe(0);
  });

  it('T12 the preview uses the same conversion (lb shown in the farm unit)', () => {
    open();
    pick(NPK10, 1000, LB, []);
    expect(tq('amendment-npk-preview').textContent).toContain('N: 45.36 kg');
  });

  it('T13 bag without kg per unit is blocked; with 22.68 it computes and notes the conversion', () => {
    open();
    pick(BAGP, 2, BAG, [P1]);
    expect(tq('amendment-kg-per-unit-wrap').style.display).toBe('');
    expect(tq('amendment-kg-per-unit-wrap').textContent).toContain('kg per bag');
    save();
    expect(status()).toBe('Enter how many kg are in 1 bag.');
    expect(getAll('amendments')).toHaveLength(0);
    fill(panel, '[data-testid="amendment-kg-per-unit"]', '22.68');
    fill(panel, '[data-testid="amendment-notes"]', 'Spring');
    save();
    expect(byLoc(P1).nKg).toBeCloseTo(45.36 * 0.2, 9);
    expect(getAll('amendments')[0].notes).toBe('Spring · 1 bag = 22.68 kg');
  });

  it('T13 the note stands alone without typed notes; kg per unit is hidden for kg / lb / ton', () => {
    open();
    pick(BAGP, 1, BAG, [P1]);
    fill(panel, '[data-testid="amendment-kg-per-unit"]', '22.68');
    save();
    expect(getAll('amendments')[0].notes).toBe('1 bag = 22.68 kg');
    seedBase();
    open();
    pick(UREA, 1, TON, []);
    expect(tq('amendment-kg-per-unit-wrap').style.display).toBe('none');
    expect(tq('amendment-unit-hint').textContent).toBe('ton (US, 2,000 lb)');
  });

  it('T14 2 ha and 6 ha split 25 % / 75 % of qty and N / P / K', () => {
    open();
    pick(NPK10, 100, KG, [P1, P2]);
    save();
    expect(byLoc(P1).qty).toBeCloseTo(25, 9);
    expect(byLoc(P2).qty).toBeCloseTo(75, 9);
    expect(byLoc(P1).nKg).toBeCloseTo(2.5, 9);
    expect(byLoc(P2).nKg).toBeCloseTo(7.5, 9);
    expect(byLoc(P2).kKg).toBeCloseTo(8.33 * 0.75, 9);
  });

  it('T14 some fields without area block Save naming them; none with area split evenly with a note', () => {
    open();
    pick(NPK10, 100, KG, [P1, NA1, NA2]);
    save();
    expect(status()).toBe('Back lot, Side lot: set an area, or deselect.');
    expect(getAll('amendments')).toHaveLength(0);
    seedBase();
    open();
    pick(NPK10, 100, KG, [NA1, NA2]);
    expect(tq('amendment-split-note').textContent).toBe('No field areas set, split evenly');
    save();
    expect(byLoc(NA1)).toMatchObject({ qty: 50, nKg: 5 });
    expect(byLoc(NA2)).toMatchObject({ qty: 50, nKg: 5 });
  });

  it('T15 the unit follows the product; the farmer can still change it', () => {
    open();
    fill(panel, '[data-testid="amendment-product"]', NPK10, 'change');
    expect(tq('amendment-unit').value).toBe(LB);
    fill(panel, '[data-testid="amendment-product"]', UREA, 'change');
    expect(tq('amendment-unit').value).toBe(TON);
    fill(panel, '[data-testid="amendment-unit"]', KG, 'change');
    fill(panel, '[data-testid="amendment-date"]', '2026-11-20');
    fill(panel, '[data-testid="amendment-qty"]', '10');
    tq('amendment-loc-' + P1).click();
    save();
    expect(getAll('amendments')[0].qtyUnitId).toBe(KG);
    // A product with no unit leaves the current unit alone.
    seedBase();
    open();
    fill(panel, '[data-testid="amendment-unit"]', KG, 'change');
    fill(panel, '[data-testid="amendment-product"]', NOUNIT, 'change');
    expect(tq('amendment-unit').value).toBe(KG);
  });

  it('T16 a product with no N / P / K warns and still saves with null nutrients', () => {
    open();
    pick(LIME, 2, TON, [P1]);
    expect(tq('amendment-npk-warning').textContent).toBe('This product has no N-P-K %, so no nutrients will be counted. Edit it in Settings → Products.');
    save();
    expect(status()).toBe('');
    expect(byLoc(P1)).toMatchObject({ nKg: null, pKg: null, kKg: null, qty: 2 });
  });

  it('T18 rate line: hidden until qty, unit and a field; imperial ac and metric ha; no-area text', () => {
    open();
    pick(NPK10, 1000, LB, []);
    expect(tq('amendment-rate').textContent).toBe('');
    tq('amendment-loc-' + P1).click();
    tq('amendment-loc-' + P2).click();
    expect(tq('amendment-rate').textContent).toBe('≈ 125.0 lb per ha');
    seedBase('imperial');
    open();
    pick(NPK10, 1000, LB, [P1, P2]);
    expect(tq('amendment-rate').textContent).toBe('≈ 50.6 lb per ac');
    seedBase();
    open();
    pick(NPK10, 1000, LB, [NA1]);
    expect(tq('amendment-rate').textContent).toBe('No field areas set');
  });

  it('T19 the filter hides unchecked non-matching fields and keeps checked ones', () => {
    open();
    tq('amendment-loc-' + P2).click();
    const rowOf = id => tq('amendment-loc-' + id).parentElement;
    fill(panel, '[data-testid="amendment-field-filter"]', 'NORTH');
    expect(rowOf(P1).style.display).toBe('flex');
    expect(rowOf(P2).style.display).toBe('flex');
    expect(rowOf(NA1).style.display).toBe('none');
    fill(panel, '[data-testid="amendment-field-filter"]', 'n1');
    expect(rowOf(P1).style.display).toBe('flex');
    expect(rowOf(NA2).style.display).toBe('none');
    fill(panel, '[data-testid="amendment-field-filter"]', '');
    expect(rowOf(NA2).style.display).toBe('flex');
  });

  it('T20 the sheet title and the #/amendments button read "Record amendment"; toolbar uses the same key', () => {
    open();
    expect(panel.querySelector('h2').textContent).toBe('Record amendment');
    const c = document.createElement('div');
    document.body.appendChild(c);
    renderAmendmentsScreen(c);
    expect(c.querySelector('[data-testid="amendments-add-btn"]').textContent).toBe('Record amendment');
    const grid = readFileSync('src/features/events/rotation-calendar/calendar-grid.js', 'utf8');
    expect(grid).toContain("'loc-mgmt-record-amendment'");
    expect(grid).toMatch(/openAmendmentSheet\(null, operationId\),\s*\}, \[t\('amendment\.addAmendment'\)\]\)/);
    expect(grid).not.toContain("'Apply input'");
    expect(grid).toContain("['Inputs & amendments']");
  });

  it('T21 manure branch: typed values stay hidden until the override, and a bag without kg per unit does not save', () => {
    seedBase('metric', { manure: true });
    open();
    tq('amendment-source-manure').click();
    expect(tq('amendment-manure-batch')).toBeNull();
    expect(tq('amendment-confinement')).toBeTruthy();
    tq('amendment-use-typed').click();
    fill(panel, '[data-testid="amendment-manure-batch"]', 'mb-1', 'change');
    fill(panel, '[data-testid="amendment-unit"]', BAG, 'change');
    fill(panel, '[data-testid="amendment-date"]', '2026-11-20');
    fill(panel, '[data-testid="amendment-qty"]', '20');
    tq('amendment-loc-' + P1).click();
    tq('amendment-loc-' + P2).click();
    expect(tq('amendment-kg-per-unit-wrap').style.display).not.toBe('none');
    save();
    expect(getAll('amendments')).toHaveLength(0);
    expect(status()).toContain('how many kg');
  });
});

describe('OI-0344a add one (T17)', () => {
  it('no products: "Add one" opens the product sheet without Settings; the saved product is selected', async () => {
    seedBase('metric', { products: false });
    expect(document.getElementById('product-sheet-wrap')).toBeNull();
    open();
    expect(tq('amendment-add-product-row').textContent).toContain('No products yet.');
    tq('amendment-add-product').click();
    const wrap = document.getElementById('product-sheet-wrap');
    expect(wrap.classList.contains('open')).toBe(true);
    expect(wrap.style.zIndex).toBe('220');
    const pp = document.getElementById('product-sheet-panel');
    pp.querySelector('input[type="text"]').value = 'Starter';
    pp.querySelector('[data-testid="product-npk-n"]').value = '12';
    pp.querySelector('[data-testid="product-sheet-unit"]').value = LB;
    button(pp, en.action.save).click();
    await flush();
    const created = getAll('inputProducts').find(p => p.name === 'Starter');
    expect(created).toBeTruthy();
    expect(tq('amendment-product').value).toBe(created.id);
    expect(tq('amendment-unit').value).toBe(LB);
    expect(tq('amendment-add-product-row')).toBeNull();
  });

  it('no manure batches: "Add one" opens the manure batch sheet; the saved batch is selected', async () => {
    seedBase('metric', { products: false });
    open();
    tq('amendment-source-manure').click();
    tq('amendment-use-typed').click();
    expect(tq('amendment-add-manure-batch-row').textContent).toContain('No manure batches yet.');
    tq('amendment-add-manure-batch').click();
    const wrap = document.getElementById('manure-batch-sheet-wrap');
    expect(wrap.classList.contains('open')).toBe(true);
    const mp = document.getElementById('manure-batch-sheet-panel');
    mp.querySelector('[data-testid="manure-batch-label"]').value = 'Winter pack';
    mp.querySelector('[data-testid="manure-batch-save"]').click();
    await flush();
    const created = getAll('manureBatches').find(b => b.label === 'Winter pack');
    expect(created).toBeTruthy();
    expect(tq('amendment-manure-batch').value).toBe(created.id);
  });
});

describe('OI-0344a amendments list rows (T18)', () => {
  const addAmendment = (id, sourceType, rows, extra = {}) => {
    seed('amendments', Amendment, { id, appliedAt: '2026-11-20T12:00:00.000Z', sourceType, totalQty: 100, ...extra });
    rows.forEach((r, i) => seed('amendmentLocations', AmendmentLocation, { id: id + '-' + i, amendmentId: id, locationId: P1, qty: 1, ...r }));
  };
  const rowText = id => document.querySelector('[data-testid="amendment-npk-' + id + '"]').textContent;
  const mountList = () => { const c = document.createElement('div'); document.body.appendChild(c); renderAmendmentsScreen(c); return c; };

  it('metric and imperial N · P · K, "—", "(partial)", manure "—" and a short date', () => {
    seedBase('metric');
    addAmendment('a-full', 'product', [{ nKg: 10, pKg: 4.37, kKg: 8.33 }], { inputProductId: NPK10 });
    addAmendment('a-none', 'product', [{ nKg: null, pKg: null, kKg: null }], { inputProductId: LIME });
    addAmendment('a-part', 'product', [{ nKg: 2, pKg: null, kKg: 1 }, { nKg: null, pKg: null, kKg: null }], { inputProductId: NPK10 });
    addAmendment('a-man', 'manure', [{ nKg: 5, pKg: 1, kKg: 1 }], { manureBatchId: null });
    addAmendment('a-legacy', 'manure', [{ nKg: null, pKg: null, kKg: null }], { manureBatchId: null });
    const c = mountList();
    expect(rowText('a-full')).toBe('N 10.0 · P 4.4 · K 8.3 kg');
    expect(rowText('a-none')).toBe('N — · P — · K —');
    expect(rowText('a-part')).toBe('N 2.0 · P — · K 1.0 kg (partial)');
    expect(rowText('a-man')).toBe('N 5.0 · P 1.0 · K 1.0 kg');
    expect(rowText('a-legacy')).toBe('N — · P — · K —');
    expect(c.querySelector('[data-testid="amendment-a-full"]').textContent).toContain('Nov 20, 26');
    expect(c.querySelector('[data-testid="amendment-a-full"]').textContent).not.toContain('2026-11-20');
    document.body.replaceChildren();
    seedBase('imperial');
    addAmendment('a-full', 'product', [{ nKg: 10, pKg: 4.37, kKg: 8.33 }], { inputProductId: NPK10 });
    mountList();
    expect(rowText('a-full')).toBe('N 22.0 · P 9.6 · K 18.4 lb');
  });
});

describe('OI-0344a amendment strings (T22)', () => {
  it('new copy is in en.json and matches the brief', () => {
    const a = en.amendment;
    expect(a.addAmendment).toBe('Record amendment');
    expect(a.noProducts).toBe('No products yet.');
    expect(a.noManureBatches).toBe('No manure batches yet.');
    expect(a.addOne).toBe('Add one');
    expect(a.tonHint).toBe('ton (US, 2,000 lb)');
    expect(a.kgPerUnit).toBe('kg per {unit}');
    expect(a.kgPerUnitRequired).toBe('Enter how many kg are in 1 {unit}.');
    expect(a.kgPerUnitNote).toBe('1 {unit} = {kg} kg');
    expect(a.areaMissing).toBe('{names}: set an area, or deselect.');
    expect(a.splitEvenly).toBe('No field areas set, split evenly');
    expect(a.rateLine).toBe('≈ {rate} {unit} per {area}');
    expect(a.rateNoArea).toBe('No field areas set');
    expect(a.noNpkWarning).toBe('This product has no N-P-K %, so no nutrients will be counted. Edit it in Settings → Products.');
    expect(a.filterFields).toBe('Filter fields');
    expect(a.listNpk).toBe('N {n} · P {p} · K {k} {unit}');
  });
});
