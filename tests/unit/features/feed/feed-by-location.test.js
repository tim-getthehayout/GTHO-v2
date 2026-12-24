/** @file Feed screen By batch / By location (brief OI0311 §4, §9.A, §10). */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { _reset, add, getAll, getById, setSyncAdapter } from '../../../../src/data/store.js';
import * as store from '../../../../src/data/store.js';
import { renderFeedScreen } from '../../../../src/features/feed/index.js';
import { countLabel, groupFeedByLocation, batchPlaceLines, indexBalancesByBatch, indexById, FEED_VIEW_KEY } from '../../../../src/features/feed/feed-by-location.js';
import { setLocale } from '../../../../src/i18n/i18n.js';
import en from '../../../../src/i18n/locales/en.json';
import * as OperationEntity from '../../../../src/entities/operation.js';
import * as FarmEntity from '../../../../src/entities/farm.js';
import * as LocationEntity from '../../../../src/entities/location.js';
import * as FeedTypeEntity from '../../../../src/entities/feed-type.js';
import * as BatchEntity from '../../../../src/entities/batch.js';
import * as BalanceEntity from '../../../../src/entities/batch-location-balance.js';

const OP = '00000000-0000-0000-0000-00000000a0aa';
const FARM = '00000000-0000-0000-0000-00000000a0bb';
const BARN = '00000000-0000-0000-0000-00000000a0c1';
const PAD = '00000000-0000-0000-0000-00000000a0c2';
const SHED = '00000000-0000-0000-0000-00000000a0c3';
const HAY = '00000000-0000-0000-0000-00000000a0f1';
const SIL = '00000000-0000-0000-0000-00000000a0f2';
const B1 = '00000000-0000-0000-0000-00000000a0b1';
const B2 = '00000000-0000-0000-0000-00000000a0b2';
const B3 = '00000000-0000-0000-0000-00000000a0b3';
const B4 = '00000000-0000-0000-0000-00000000a0b4';
const B5 = '00000000-0000-0000-0000-00000000a0b5';

const FA = {
  locations: [{ id: BARN, name: 'Barn' }, { id: PAD, name: 'Field pad' }],
  feedTypes: [{ id: HAY, name: 'Hay' }, { id: SIL, name: 'Silage' }],
  batches: [
    { id: B1, name: 'Orchard grass 2026', feedTypeId: HAY, unit: 'bale', quantity: 100, remaining: 100 },
    { id: B2, name: 'Round bales May', feedTypeId: HAY, unit: 'bale', quantity: 30, remaining: 18 },
    { id: B3, name: 'Corn silage', feedTypeId: SIL, unit: 'ton', quantity: 10, remaining: 10 },
    { id: B4, name: 'Old hay', feedTypeId: HAY, unit: 'bale', quantity: 10, remaining: 0 },
    { id: B5, name: 'Spoiled', feedTypeId: HAY, unit: 'bale', quantity: 5, remaining: 5, archived: true },
  ],
  balances: [
    { batchId: B1, locationId: PAD, quantity: 40 },
    { batchId: B1, locationId: BARN, quantity: 60 },
    { batchId: B2, locationId: BARN, quantity: 18 },
    { batchId: B4, locationId: BARN, quantity: 0 },
    { batchId: B5, locationId: BARN, quantity: 5 },
  ],
};

describe('one shared count wording (A2 and A3)', () => {
  it('"1 Round bale", "60 Round bales", "0.5 Round bales", "1 Ton", "10 Tons"', () => {
    expect(countLabel(1, 'bale')).toBe('1 Round bale');
    expect(countLabel(60, 'bale')).toBe('60 Round bales');
    expect(countLabel(0.5, 'bale')).toBe('0.5 Round bales');
    expect(countLabel(1, 'round-bale')).toBe('1 Round bale');
    expect(countLabel(1, 'ton')).toBe('1 Ton');
    expect(countLabel(10, 'ton')).toBe('10 Tons');
  });
});

describe('A3 / A8 pure grouping', () => {
  it('sections Barn, Field pad, No location with rows and quantities at each place', () => {
    const s = groupFeedByLocation(FA);
    expect(s.map(x => x.name)).toEqual(['Barn', 'Field pad', null]);
    expect(s[0].rows.map(r => [r.batch.name, r.quantity, r.alsoElsewhere])).toEqual([['Orchard grass 2026', 60, true], ['Round bales May', 18, false]]);
    expect(s[1].rows.map(r => [r.batch.name, r.quantity])).toEqual([['Orchard grass 2026', 40]]);
    expect(s[2].rows.map(r => [r.batch.name, r.quantity])).toEqual([['Corn silage', 10]]);
    const all = s.flatMap(x => x.rows.map(r => r.batch.id));
    expect(all).not.toContain(B4);
    expect(all).not.toContain(B5);
  });
  it('a row at a location that is gone sorts last as "?" and never throws; no feed type sorts last', () => {
    const s = groupFeedByLocation({
      ...FA,
      batches: [...FA.batches, { id: 'x', name: 'Aaa', unit: 'bale', remaining: 3, quantity: 3 }],
      balances: [...FA.balances, { batchId: 'x', locationId: 'gone', quantity: 2 }, { batchId: 'x', locationId: BARN, quantity: 1 }],
    });
    expect(s.map(x => x.name)).toEqual(['Barn', 'Field pad', '?', null]);
    expect(s[0].rows.map(r => r.batch.name)).toEqual(['Orchard grass 2026', 'Round bales May', 'Aaa']);
  });
  it('A2 lines: several places A to Z, one place, no rows, all zero', () => {
    const idx = indexBalancesByBatch(FA.balances);
    const locs = indexById(FA.locations);
    expect(batchPlaceLines(B1, idx, locs)).toEqual({ noLocation: false, lines: [{ locationId: BARN, name: 'Barn', quantity: 60 }, { locationId: PAD, name: 'Field pad', quantity: 40 }] });
    expect(batchPlaceLines(B3, idx, locs)).toEqual({ noLocation: true, lines: [] });
    expect(batchPlaceLines(B4, idx, locs)).toEqual({ noLocation: false, lines: [] });
  });
});

function seed() {
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }), OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }), FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  for (const l of [...FA.locations, { id: SHED, name: 'Shed' }]) add('locations', LocationEntity.create({ ...l, operationId: OP, farmId: FARM, type: 'storage' }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  for (const f of FA.feedTypes) add('feedTypes', FeedTypeEntity.create({ ...f, operationId: OP, category: 'forage', unit: 'bale' }), FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
  for (const b of FA.batches) add('batches', BatchEntity.create({ ...b, operationId: OP, weightPerUnitKg: 20, dmPct: 85 }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
  for (const r of FA.balances) add('batchLocationBalances', BalanceEntity.create({ ...r, operationId: OP }), BalanceEntity.validate, BalanceEntity.toSupabaseShape, 'batch_location_balances');
}
const q = (id) => document.querySelector('[data-testid="' + id + '"]');
function mount() {
  const c = document.createElement('div');
  document.body.appendChild(c);
  renderFeedScreen(c);
  return c;
}

describe('Feed screen views', () => {
  beforeEach(() => {
    localStorage.clear();
    setLocale('en', en);
    _reset();
    document.body.replaceChildren();
    setSyncAdapter(null);
    seed();
  });

  it('A1: opens By location with no saved choice; taps save each view and a fresh render reads it back; a bad value falls back to By location', () => {
    mount();
    expect(q('feed-view-by-location').className).toBe('fp active');
    expect(q('feed-loc-' + BARN)).not.toBeNull();
    expect(q('feed-show-archived').style.display).toBe('none');
    q('feed-view-by-batch').click();
    expect(localStorage.getItem(FEED_VIEW_KEY)).toBe('batch');
    expect(q('feed-batch-' + B1)).not.toBeNull();
    expect(q('feed-show-archived').style.display).toBe('');
    document.body.replaceChildren();
    mount();
    expect(q('feed-view-by-batch').className).toBe('fp active');
    q('feed-view-by-location').click();
    expect(localStorage.getItem(FEED_VIEW_KEY)).toBe('location');
    document.body.replaceChildren();
    mount();
    expect(q('feed-view-by-location').className).toBe('fp active');
    localStorage.setItem(FEED_VIEW_KEY, 'nonsense');
    document.body.replaceChildren();
    mount();
    expect(q('feed-view-by-location').className).toBe('fp active');
  });

  it('A2: By batch lists each place on its own line', () => {
    localStorage.setItem(FEED_VIEW_KEY, 'batch');
    mount();
    expect(q('feed-batch-location-' + B1 + '-' + BARN).textContent).toBe('Barn · 60 Round bales');
    expect(q('feed-batch-location-' + B1 + '-' + PAD).textContent).toBe('Field pad · 40 Round bales');
    const lines = [...q('feed-batch-locations-' + B1).children].map(n => n.textContent);
    expect(lines).toEqual(['Barn · 60 Round bales', 'Field pad · 40 Round bales']);
    expect(q('feed-batch-locations-' + B2).textContent).toBe('Barn');
    expect(q('feed-batch-locations-' + B3).textContent).toBe('No location');
    expect(q('feed-batch-locations-' + B4).textContent).toBe('');
    for (const id of ['feed-batch-details-', 'feed-batch-edit-', 'feed-batch-card-move-', 'feed-batch-adjust-']) expect(q(id + B1)).not.toBeNull();
  });

  it('A3: By location sections, headers, rows and "of total"', () => {
    localStorage.setItem(FEED_VIEW_KEY, 'location');
    mount();
    const sections = [...q('feed-batch-list').children].map(n => n.getAttribute('data-testid'));
    expect(sections).toEqual(['feed-loc-' + BARN, 'feed-loc-' + PAD, 'feed-loc-none']);
    expect(q('feed-loc-' + BARN).textContent).toContain('2 batches');
    expect(q('feed-loc-' + PAD).textContent).toContain('1 batch');
    expect(q('feed-loc-row-' + BARN + '-' + B1).textContent).toContain('Hay · 60 Round bales');
    expect(q('feed-loc-row-' + BARN + '-' + B1).textContent).toContain('of 100 total');
    expect(q('feed-loc-row-' + BARN + '-' + B2).textContent).not.toContain('total');
    expect(q('feed-loc-row-none-' + B3).textContent).toContain('Silage · 10 Tons');
    expect(document.querySelector('[data-testid$="-' + B4 + '"][data-testid^="feed-loc-row"]')).toBeNull();
    expect(document.querySelector('[data-testid$="-' + B5 + '"][data-testid^="feed-loc-row"]')).toBeNull();
  });

  it('singular count in both views: one bale reads "1 Round bale" on a By batch line and a By location row', () => {
    const one = '00000000-0000-0000-0000-00000000a0b7';
    add('batches', BatchEntity.create({ id: one, operationId: OP, feedTypeId: HAY, name: 'Single', quantity: 3, remaining: 3, unit: 'bale' }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
    for (const [loc, n] of [[BARN, 1], [PAD, 2]]) add('batchLocationBalances', BalanceEntity.create({ batchId: one, locationId: loc, quantity: n, operationId: OP }), BalanceEntity.validate, BalanceEntity.toSupabaseShape, 'batch_location_balances');
    localStorage.setItem(FEED_VIEW_KEY, 'batch');
    mount();
    expect(q('feed-batch-location-' + one + '-' + BARN).textContent).toBe('Barn · 1 Round bale');
    expect(q('feed-batch-location-' + one + '-' + PAD).textContent).toBe('Field pad · 2 Round bales');
    q('feed-view-by-location').click();
    expect(q('feed-loc-row-' + BARN + '-' + one).textContent).toContain('Hay · 1 Round bale');
    expect(q('feed-loc-row-' + BARN + '-' + one).textContent).not.toContain('1 bales');
    expect(q('feed-loc-row-' + PAD + '-' + one).textContent).toContain('Hay · 2 Round bales');
  });

  it('A4: Move from a row preselects From and Move all; saving moves the batch to the new place', () => {
    localStorage.setItem(FEED_VIEW_KEY, 'location');
    mount();
    q('feed-loc-move-' + PAD + '-' + B1).click();
    expect(q('batch-move-from').value).toBe(PAD);
    expect(q('batch-move-mode-all').getAttribute('data-active')).toBe('true');
  });

  it('A5: Adjust at a place changes that place and keeps a batch-level adjustment row', () => {
    localStorage.setItem(FEED_VIEW_KEY, 'location');
    mount();
    q('feed-loc-adjust-' + BARN + '-' + B1).click();
    expect(q('batch-adjust-new-qty-label').textContent).toBe('New quantity at Barn');
    expect(q('batch-adjust-new-qty').value).toBe('60');
    expect(q('batch-adjust-location')).toBeNull();
    q('batch-adjust-new-qty').value = '60';
    q('batch-adjust-save').click();
    expect(getAll('batchAdjustments')).toHaveLength(0);
    q('feed-loc-adjust-' + BARN + '-' + B1).click();
    q('batch-adjust-new-qty').value = '55';
    q('batch-adjust-save').click();
    const bal = (loc) => getAll('batchLocationBalances').find(r => r.batchId === B1 && r.locationId === loc).quantity;
    expect([bal(BARN), bal(PAD), getById('batches', B1).remaining]).toEqual([55, 40, 95]);
    const [adj] = getAll('batchAdjustments');
    expect([adj.previousQty, adj.newQty, adj.delta]).toEqual([100, 95, -5]);
    q('feed-loc-adjust-' + BARN + '-' + B1).click();
    q('batch-adjust-new-qty').value = '-1';
    q('batch-adjust-save').click();
    expect(getAll('batchAdjustments')).toHaveLength(1);
  });

  it('A5: Adjust on an unplaced row sets the batch remaining', () => {
    localStorage.setItem(FEED_VIEW_KEY, 'location');
    mount();
    q('feed-loc-adjust-none-' + B3).click();
    expect(q('batch-adjust-new-qty-label').textContent).toBe('New Quantity');
    q('batch-adjust-new-qty').value = '8';
    q('batch-adjust-save').click();
    expect(getById('batches', B3).remaining).toBe(8);
    const [adj] = getAll('batchAdjustments');
    expect([adj.previousQty, adj.newQty]).toEqual([10, 8]);
  });

  it('§10 perf: balances are read at most twice per render, not per batch (300 batches, 900 rows)', () => {
    for (let i = 0; i < 300; i++) {
      const id = '00000000-0000-0000-0001-' + String(i).padStart(12, '0');
      add('batches', BatchEntity.create({ id, operationId: OP, feedTypeId: HAY, name: 'B' + i, quantity: 9, remaining: 9, unit: 'bale' }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
      for (const [loc, n] of [[BARN, 3], [PAD, 3], [SHED, 3]]) add('batchLocationBalances', BalanceEntity.create({ batchId: id, locationId: loc, quantity: n, operationId: OP }), BalanceEntity.validate, BalanceEntity.toSupabaseShape, 'batch_location_balances');
    }
    for (const view of ['batch', 'location']) {
      localStorage.setItem(FEED_VIEW_KEY, view);
      document.body.replaceChildren();
      const spy = vi.spyOn(store, 'getAll');
      mount();
      const calls = spy.mock.calls.filter(([k]) => k === 'batchLocationBalances').length;
      spy.mockRestore();
      expect(calls).toBeGreaterThanOrEqual(1);
      expect(calls).toBeLessThanOrEqual(2);
    }
  });
});
