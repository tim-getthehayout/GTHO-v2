/**
 * @file OI-0344a §4A / §13.3 (brief design-scratch/OI-0344_NET_NUTRIENT_FLOW_2026-12-14.md, rev 4): Harvest
 * sheet field list, row checks, durable save and batch id; the batch sheet's Source field for Harvest
 * batches (new, edit linked, legacy unlinked). Seeded store only, synthetic ids.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const forced = vi.hoisted(() => ({ failFieldRow: false }));
vi.mock('../../src/entities/harvest-event-field.js', async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    validate: (record) => (forced.failFieldRow ? { valid: false, errors: ['forced failure'] } : original.validate(record)),
  };
});

import { readFileSync } from 'node:fs';
import { resetForms, seed, fill, OP, FARM } from './manual-entry-helpers.js';
import { getAll, getById } from '../../src/data/store.js';
import * as Location from '../../src/entities/location.js';
import * as FeedType from '../../src/entities/feed-type.js';
import * as Batch from '../../src/entities/batch.js';
import * as HarvestEvent from '../../src/entities/harvest-event.js';
import * as HarvestEventField from '../../src/entities/harvest-event-field.js';
import { openHarvestSheet } from '../../src/features/harvest/index.js';
import { openBatchSheet } from '../../src/features/feed/batch-sheets.js';
import { balancesFor } from '../../src/features/feed/batch-balances.js';
import en from '../../src/i18n/locales/en.json';

const P1 = 'loc-p1', P2 = 'loc-p2', NOUSE = 'loc-nouse', MIX = 'loc-mix', CROP = 'loc-crop';
const ARCH = 'loc-arch', BARN = 'loc-barn', CONF = 'loc-conf';
const HAY = 'ft-hay', OFF = 'ft-off';
const ROW_MSG = 'Grass hay, Field 2: pick a field and enter a bale count, or remove the row.';

function seedLand() {
  seed('locations', Location, { id: P1, farmId: FARM, name: 'North pasture', type: 'land', landUse: 'pasture', areaHectares: 2, fieldCode: 'N1' });
  seed('locations', Location, { id: P2, farmId: FARM, name: 'South pasture', type: 'land', landUse: 'pasture', areaHectares: 6 });
  seed('locations', Location, { id: NOUSE, farmId: FARM, name: 'Back lot', type: 'land' });
  seed('locations', Location, { id: MIX, farmId: FARM, name: 'Creek flat', type: 'land', landUse: 'mixed_use', areaHectares: 3 });
  seed('locations', Location, { id: CROP, farmId: FARM, name: 'Corn ground', type: 'land', landUse: 'crop', areaHectares: 5 });
  seed('locations', Location, { id: ARCH, farmId: FARM, name: 'Old pasture', type: 'land', landUse: 'pasture', archived: true });
  seed('locations', Location, { id: BARN, farmId: FARM, name: 'Hay barn', type: 'storage' });
  seed('locations', Location, { id: CONF, farmId: FARM, name: 'Dry lot', type: 'confinement' });
}
function seedFeedTypes() {
  seed('feedTypes', FeedType, { id: HAY, name: 'Grass hay', category: 'hay', unit: 'bale', dmPct: 90, defaultWeightKg: 272, cuttingNumber: 1, harvestActive: true });
  seed('feedTypes', FeedType, { id: OFF, name: 'Old silage', category: 'silage', unit: 'bale', harvestActive: false });
}
const panel = () => document.getElementById('harvest-sheet-panel');
const q = (sel) => panel().querySelector(sel);
const rows = () => [...panel().querySelectorAll('[data-testid^="harvest-row-' + HAY + '-"]')];
const rowCtl = (i, name) => rows()[i].querySelector('[data-testid="harvest-row-' + name + '"]');
const setRow = (i, name, value, event = 'change') => { const c = rowCtl(i, name); c.value = value; c.dispatchEvent(new Event(event, { bubbles: true })); };
const counts = () => [getAll('harvestEvents').length, getAll('batches').length, getAll('harvestEventFields').length];
function openTiles(opts) {
  openHarvestSheet(OP, opts);
  q('input[type="date"]').value = '2026-11-10';
  q('input[type="date"]').dispatchEvent(new Event('change'));
  q('[data-testid="harvest-tile-' + HAY + '"]').click();
}
const goodRow0 = () => { setRow(0, 'field', P1); setRow(0, 'qty', '100'); setRow(0, 'weight', '272'); };
const addRow = () => q('[data-testid="harvest-add-field-row"]').click();
const save = () => q('[data-testid="harvest-save"]').click();

describe('OI-0344a Harvest sheet', () => {
  beforeEach(() => { forced.failFieldRow = false; resetForms('metric'); seedLand(); seedFeedTypes(); });

  it('T1 field picker lists every non-archived land location; chips filter; empty state', () => {
    openHarvestSheet(OP, { fieldMode: true });
    const cards = () => [...panel().querySelectorAll('[data-testid^="harvest-field-card-"]')].map(n => n.dataset.testid.replace('harvest-field-card-', '')).sort();
    expect(cards()).toEqual([CROP, MIX, NOUSE, P1, P2].sort());
    const chips = [...panel().querySelectorAll('[data-testid^="harvest-field-chip-"]')].map(n => n.textContent);
    expect(chips).toEqual(['All', 'Pasture', 'Mixed-use', 'Crop']);
    q('[data-testid="harvest-field-chip-pasture"]').click();
    expect(cards()).toEqual([NOUSE, P1, P2].sort());
    q('[data-testid="harvest-field-chip-mixed_use"]').click();
    expect(cards()).toEqual([MIX]);
    q('[data-testid="harvest-field-chip-crop"]').click();
    expect(cards()).toEqual([CROP]);
    // Tile-grid dropdown uses the same list; a preselected pasture shows selected.
    openTiles({ preSelectedLocationId: P1 });
    const opts = [...rowCtl(0, 'field').options].map(o => o.value).filter(Boolean).sort();
    expect(opts).toEqual([CROP, MIX, NOUSE, P1, P2].sort());
    expect(rowCtl(0, 'field').value).toBe(P1);
    // Inactive feed types have no tile.
    expect(q('[data-testid="harvest-tile-' + OFF + '"]')).toBeNull();
  });

  it('T1 empty state when there is no land location', () => {
    resetForms('metric');
    seed('locations', Location, { id: BARN, farmId: FARM, name: 'Hay barn', type: 'storage' });
    openHarvestSheet(OP, { fieldMode: true });
    expect(q('[data-testid="harvest-field-empty"]').textContent).toBe('No land locations set up.');
  });

  it('T2 a row with a bale count but no field blocks Save, names the row, writes nothing', () => {
    openTiles();
    goodRow0();
    addRow();
    setRow(1, 'qty', '5');
    save();
    expect(counts()).toEqual([0, 0, 0]);
    expect(rows()[1].querySelector('[data-testid="harvest-row-error"]').textContent).toBe(ROW_MSG);
    expect(rows()[0].querySelector('[data-testid="harvest-row-error"]')).toBeNull();
  });

  it('T2 a row with a field but bale count 0 blocks Save the same way', () => {
    openTiles();
    goodRow0();
    addRow();
    setRow(1, 'field', P2);
    setRow(1, 'qty', '0');
    save();
    expect(counts()).toEqual([0, 0, 0]);
    expect(rows()[1].querySelector('[data-testid="harvest-row-error"]').textContent).toBe(ROW_MSG);
  });

  it('T3 an untouched extra row is ignored and the good row saves', () => {
    openTiles();
    goodRow0();
    addRow();
    save();
    expect(counts()).toEqual([1, 1, 1]);
    expect(panel().querySelector('[data-testid="harvest-row-error"]')).toBeNull();
  });

  it('T3 keeps "Each tile needs …" when no row is usable', () => {
    openTiles();
    save();
    expect(counts()).toEqual([0, 0, 0]);
    expect(panel().textContent).toContain('Each tile needs at least one field row with field + bale count');
  });

  it('T4 the saved batch is source harvest with batchNumber = the shown batch id; the field row links batch and field', () => {
    openTiles();
    goodRow0();
    const shownId = rowCtl(0, 'batch-id').value;
    expect(shownId).toMatch(/N1/);
    save();
    const [batch] = getAll('batches');
    expect(batch).toMatchObject({ source: 'harvest', batchNumber: shownId, quantity: 100, feedTypeId: HAY });
    const [fieldRow] = getAll('harvestEventFields');
    expect(fieldRow).toMatchObject({ batchId: batch.id, locationId: P1, quantity: 100, feedTypeId: HAY, cuttingNumber: 1 });
    expect(getAll('harvestEvents')[0]).toMatchObject({ date: '2026-11-10' });
  });

  it('T4 an edited batch id is saved trimmed', () => {
    openTiles();
    goodRow0();
    setRow(0, 'batch-id', '  LOT-7 ', 'input');
    save();
    expect(getAll('batches')[0].batchNumber).toBe('LOT-7');
  });

  it('T5 a failing field-row write rolls back the event and batch (one durable write)', () => {
    openTiles();
    goodRow0();
    forced.failFieldRow = true;
    save();
    expect(counts()).toEqual([0, 0, 0]);
    expect(q('.auth-error').textContent).not.toBe('');
    forced.failFieldRow = false;
    save();
    expect(counts()).toEqual([1, 1, 1]);
    const keys = Object.keys(JSON.parse(localStorage.getItem('gtho_v2_write_receipts') || '{}')).map(k => JSON.parse(k));
    expect(keys.filter(k => k[1] === 'harvest-sheet')).toHaveLength(1);
  });

  it('H7 empty tile hint reads the new copy', () => {
    resetForms('metric');
    seedLand();
    openHarvestSheet(OP);
    expect(panel().textContent).toContain('Turn a feed type on in Feed types to harvest it.');
  });
});

// ─── Batch sheet ─────────────────────────────────────────────────────────

function mountBatchSheet(existing = null) {
  if (!document.getElementById('batch-sheet-wrap')) {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-wrap';
    wrap.id = 'batch-sheet-wrap';
    const p = document.createElement('div');
    p.className = 'sheet-panel';
    p.id = 'batch-sheet-panel';
    wrap.appendChild(p);
    document.body.appendChild(wrap);
  }
  openBatchSheet(existing, OP);
  return document.getElementById('batch-sheet-panel');
}
const bq = (sel) => document.querySelector('#batch-sheet-panel ' + sel);
const status = () => bq('[data-testid="batch-sheet-status"]').textContent;
const receiptKinds = () => Object.keys(JSON.parse(localStorage.getItem('gtho_v2_write_receipts') || '{}')).map(k => JSON.parse(k)[1]);
function fillNew(source) {
  fill(document, '#batch-sheet-panel [data-testid="batch-sheet-feed-type"]', HAY, 'change');
  bq('[data-testid="batch-sheet-name"]').value = 'Dec hay';
  bq('[data-testid="batch-sheet-quantity"]').value = '20';
  bq('[data-testid="batch-sheet-unit"]').value = 'bale';
  bq('[data-testid="batch-sheet-weight"]').value = '272';
  fill(document, '#batch-sheet-panel [data-testid="batch-sheet-source"]', source, 'change');
  bq('[data-testid="batch-location-item-' + BARN + '"]').click();
}
const saveBatch = () => bq('[data-testid="batch-sheet-save"]').click();
function seedLinked() {
  const batch = seed('batches', Batch, { id: 'b-linked', feedTypeId: HAY, name: 'Grass hay 2026-11-10', source: 'harvest', quantity: 100, remaining: 100, unit: 'bale', weightPerUnitKg: 272, purchaseDate: '2026-11-10' });
  seed('harvestEvents', HarvestEvent, { id: 'he-1', date: '2026-11-10' });
  seed('harvestEventFields', HarvestEventField, { id: 'hef-1', harvestEventId: 'he-1', locationId: P1, feedTypeId: HAY, quantity: 100, weightPerUnitKg: 272, batchId: batch.id });
  return batch;
}

describe('OI-0344a batch sheet Source field', () => {
  beforeEach(() => { forced.failFieldRow = false; resetForms('metric'); seedLand(); seedFeedTypes(); });

  it('T6 new Harvest batch: field and harvest date required; one durable write with batch, event, field row and placement', () => {
    mountBatchSheet();
    expect(bq('[data-testid="batch-sheet-source-field-wrap"]').style.display).toBe('none');
    expect(bq('[data-testid="batch-sheet-purchase-date-label"]').textContent).toBe('Purchase Date');
    fillNew('harvest');
    expect(bq('[data-testid="batch-sheet-source-field-wrap"]').style.display).toBe('');
    expect(bq('[data-testid="batch-sheet-purchase-date-label"]').textContent).toBe('Harvest date');
    const fieldOpts = [...bq('[data-testid="batch-sheet-source-field"]').options];
    expect(fieldOpts[0].textContent).toBe('— pick field —');
    expect(fieldOpts.map(o => o.value).filter(Boolean).sort()).toEqual([CROP, MIX, NOUSE, P1, P2].sort());
    saveBatch();
    expect(status()).toBe('Pick the source field this harvest came from.');
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-source-field"]', P2, 'change');
    bq('[data-testid="batch-sheet-purchase-date"]').value = '';
    saveBatch();
    expect(status()).toBe('Enter the harvest date.');
    expect(getAll('batches')).toHaveLength(0);
    bq('[data-testid="batch-sheet-purchase-date"]').value = '2026-12-01';
    saveBatch();
    const [batch] = getAll('batches');
    expect(batch).toMatchObject({ source: 'harvest', quantity: 20, purchaseDate: '2026-12-01' });
    expect(getAll('harvestEvents')).toHaveLength(1);
    expect(getAll('harvestEvents')[0]).toMatchObject({ date: '2026-12-01', notes: null });
    expect(getAll('harvestEventFields')).toHaveLength(1);
    expect(getAll('harvestEventFields')[0]).toMatchObject({
      harvestEventId: getAll('harvestEvents')[0].id, locationId: P2, feedTypeId: HAY, quantity: 20,
      weightPerUnitKg: 272, dmPct: null, cuttingNumber: 1, batchId: batch.id,
    });
    expect(balancesFor(batch.id)).toHaveLength(1);
    expect(balancesFor(batch.id)[0]).toMatchObject({ locationId: BARN, quantity: 20 });
    expect(receiptKinds()).toEqual(['batch-harvest']);
  });

  it('T6 a new Harvest batch needs a quantity above 0', () => {
    mountBatchSheet();
    fillNew('harvest');
    bq('[data-testid="batch-sheet-quantity"]').value = '0';
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-source-field"]', P2, 'change');
    bq('[data-testid="batch-sheet-purchase-date"]').value = '2026-12-01';
    saveBatch();
    expect(status()).toBe('Enter how many were harvested.');
    expect(getAll('batches')).toHaveLength(0);
  });

  it('T6 a failing field-row write leaves no batch, event or placement', () => {
    mountBatchSheet();
    fillNew('harvest');
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-source-field"]', P2, 'change');
    bq('[data-testid="batch-sheet-purchase-date"]').value = '2026-12-01';
    forced.failFieldRow = true;
    saveBatch();
    expect([getAll('batches').length, getAll('harvestEvents').length, getAll('batchMoves').length]).toEqual([0, 0, 0]);
  });

  it('T7 new Purchase batch: no Source field, no harvest rows, placement as before', () => {
    mountBatchSheet();
    fillNew('purchase');
    expect(bq('[data-testid="batch-sheet-source-field-wrap"]').style.display).toBe('none');
    bq('[data-testid="batch-sheet-purchase-date"]').value = '';
    saveBatch();
    const [batch] = getAll('batches');
    expect(batch).toMatchObject({ source: 'purchase', quantity: 20, purchaseDate: null });
    expect(getAll('harvestEvents')).toHaveLength(0);
    expect(getAll('harvestEventFields')).toHaveLength(0);
    expect(balancesFor(batch.id)[0]).toMatchObject({ locationId: BARN, quantity: 20 });
    expect(receiptKinds()).toEqual(['batch-place']);
  });

  it('T8 linked batch: field can move but not clear; quantity edit leaves the harvest row; source stays Harvest', () => {
    const batch = seedLinked();
    mountBatchSheet(batch);
    const sel = bq('[data-testid="batch-sheet-source-field"]');
    expect(sel.value).toBe(P1);
    expect([...sel.options].some(o => o.value === '')).toBe(false);
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-source-field"]', P2, 'change');
    bq('[data-testid="batch-sheet-quantity"]').value = '90';
    saveBatch();
    expect(getById('harvestEventFields', 'hef-1')).toMatchObject({ locationId: P2, quantity: 100, weightPerUnitKg: 272 });
    expect(getById('batches', batch.id).quantity).toBe(90);
    expect(getAll('harvestEventFields')).toHaveLength(1);
    expect(getAll('harvestEvents')).toHaveLength(1);

    mountBatchSheet(getById('batches', batch.id));
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-source"]', 'purchase', 'change');
    saveBatch();
    expect(status()).toBe('This batch is linked to its harvest field, so its source stays Harvest.');
    expect(getById('batches', batch.id).source).toBe('harvest');
  });

  it('T9 legacy Harvest batch with no link: Save needs a field; with one it creates the link', () => {
    const batch = seed('batches', Batch, { id: 'b-legacy', feedTypeId: HAY, name: 'Old hay', source: 'harvest', quantity: 30, remaining: 30, unit: 'bale', weightPerUnitKg: 250, purchaseDate: '2026-06-01' });
    mountBatchSheet(batch);
    expect(bq('[data-testid="batch-sheet-source-field"]').value).toBe('');
    saveBatch();
    expect(status()).toBe('Pick the source field this harvest came from.');
    expect(getAll('harvestEventFields')).toHaveLength(0);
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-source-field"]', NOUSE, 'change');
    saveBatch();
    expect(getAll('harvestEvents')).toHaveLength(1);
    expect(getAll('harvestEvents')[0].date).toBe('2026-06-01');
    expect(getAll('harvestEventFields')).toHaveLength(1);
    expect(getAll('harvestEventFields')[0]).toMatchObject({ batchId: batch.id, locationId: NOUSE, quantity: 30, weightPerUnitKg: 250 });
  });

  it('T9 changing a Purchase batch to Harvest also creates the link', () => {
    const batch = seed('batches', Batch, { id: 'b-buy', feedTypeId: HAY, name: 'Bought hay', source: 'purchase', quantity: 12, remaining: 12, unit: 'bale', purchaseDate: '2026-10-01' });
    mountBatchSheet(batch);
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-source"]', 'harvest', 'change');
    fill(document, '#batch-sheet-panel [data-testid="batch-sheet-source-field"]', P1, 'change');
    saveBatch();
    expect(getById('batches', batch.id).source).toBe('harvest');
    expect(getAll('harvestEventFields')[0]).toMatchObject({ batchId: batch.id, locationId: P1, quantity: 12 });
  });
});

describe('OI-0344a harvest strings (T22)', () => {
  it('new Harvest and batch-sheet copy lives in en.json and matches the brief', () => {
    expect(en.harvest.noLandLocations).toBe('No land locations set up.');
    expect(en.harvest.rowIncomplete).toBe('{feedType}, Field {n}: pick a field and enter a bale count, or remove the row.');
    expect(en.harvest.noTypesHint).toBe('Turn a feed type on in Feed types to harvest it.');
    expect(en.feed.batchSourceField).toBe('Source field');
    expect(en.feed.batchHarvestDate).toBe('Harvest date');
    expect(en.feed.harvestFieldRequired).toBe('Pick the source field this harvest came from.');
    expect(en.feed.harvestDateRequired).toBe('Enter the harvest date.');
    expect(en.feed.harvestQuantityRequired).toBe('Enter how many were harvested.');
    expect(en.feed.harvestSourceLocked).toBe('This batch is linked to its harvest field, so its source stays Harvest.');
    // The batch entity has no source rule (H6): enforcement is in the save paths only.
    expect(readFileSync('src/entities/batch.js', 'utf8')).not.toMatch(/harvest_event_fields|harvestEventFields/);
  });
});
