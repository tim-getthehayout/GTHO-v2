/** @file Log feeding grouped by storage location (brief OI0311 §5, §9.B). */
import { describe, it, expect, beforeEach } from 'vitest';
import { _reset, add, getAll, getById, setSyncAdapter } from '../../../../src/data/store.js';
import { openDeliverFeedSheet } from '../../../../src/features/feed/delivery.js';
import { setLocale, t } from '../../../../src/i18n/i18n.js';
import en from '../../../../src/i18n/locales/en.json';
import * as OperationEntity from '../../../../src/entities/operation.js';
import * as FarmEntity from '../../../../src/entities/farm.js';
import * as LocationEntity from '../../../../src/entities/location.js';
import * as FeedTypeEntity from '../../../../src/entities/feed-type.js';
import * as BatchEntity from '../../../../src/entities/batch.js';
import * as BalanceEntity from '../../../../src/entities/batch-location-balance.js';
import * as EventEntity from '../../../../src/entities/event.js';
import * as PaddockWindowEntity from '../../../../src/entities/event-paddock-window.js';

const OP = '00000000-0000-0000-0000-00000000b0aa';
const FARM = '00000000-0000-0000-0000-00000000b0bb';
const BARN = '00000000-0000-0000-0000-00000000b0c1';
const PAD = '00000000-0000-0000-0000-00000000b0c2';
const PASTURE = '00000000-0000-0000-0000-00000000b0c3';
const HAY = '00000000-0000-0000-0000-00000000b0f1';
const SIL = '00000000-0000-0000-0000-00000000b0f2';
const B1 = '00000000-0000-0000-0000-00000000b0b1';
const B2 = '00000000-0000-0000-0000-00000000b0b2';
const B3 = '00000000-0000-0000-0000-00000000b0b3';
const B5 = '00000000-0000-0000-0000-00000000b0b5';
const EVT = '00000000-0000-0000-0000-00000000b0e1';

function seed() {
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }), OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }), FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  for (const [id, name, type] of [[BARN, 'Barn', 'storage'], [PAD, 'Field pad', 'storage'], [PASTURE, 'North', 'land']]) {
    add('locations', LocationEntity.create({ id, name, type, ...(type === 'land' ? { landUse: 'pasture' } : {}), operationId: OP, farmId: FARM }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  }
  for (const [id, name] of [[HAY, 'Hay'], [SIL, 'Silage']]) add('feedTypes', FeedTypeEntity.create({ id, name, operationId: OP, category: 'forage', unit: 'bale' }), FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
  for (const b of [
    { id: B1, name: 'Orchard grass 2026', feedTypeId: HAY, unit: 'bale', quantity: 100, remaining: 100 },
    { id: B2, name: 'Round bales May', feedTypeId: HAY, unit: 'bale', quantity: 30, remaining: 18 },
    { id: B3, name: 'Corn silage', feedTypeId: SIL, unit: 'ton', quantity: 10, remaining: 10 },
    { id: B5, name: 'Spoiled', feedTypeId: HAY, unit: 'bale', quantity: 5, remaining: 5, archived: true },
  ]) add('batches', BatchEntity.create({ ...b, operationId: OP, weightPerUnitKg: 20, dmPct: 85 }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
  for (const r of [[B1, BARN, 60], [B1, PAD, 40], [B2, BARN, 18], [B5, BARN, 5]]) {
    add('batchLocationBalances', BalanceEntity.create({ batchId: r[0], locationId: r[1], quantity: r[2], operationId: OP }), BalanceEntity.validate, BalanceEntity.toSupabaseShape, 'batch_location_balances');
  }
  add('events', EventEntity.create({ id: EVT, operationId: OP, farmId: FARM }), EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  add('eventPaddockWindows', PaddockWindowEntity.create({ operationId: OP, eventId: EVT, locationId: PASTURE, dateOpened: '2026-01-01' }), PaddockWindowEntity.validate, PaddockWindowEntity.toSupabaseShape, 'event_paddock_windows');
}
const q = (id) => document.querySelector('[data-testid="' + id + '"]');
const panel = () => document.getElementById('deliver-feed-sheet-panel');
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
function bump(times) {
  const plus = [...panel().querySelectorAll('.qty-btn')].find(btn => btn.textContent === '+');
  for (let i = 0; i < times; i++) plus.click();
}
const save = () => panel().querySelector('.btn-green').click();
const bal = (b, l) => getAll('batchLocationBalances').find(r => r.batchId === b && r.locationId === l).quantity;

describe('Log feeding by storage location', () => {
  let binding;
  beforeEach(() => {
    localStorage.clear();
    setLocale('en', en);
    _reset();
    document.body.replaceChildren();
    setSyncAdapter(null);
    seed();
    binding = null;
    openDeliverFeedSheet({ id: EVT }, OP, { review: { bind(value) { binding = value; }, requestConfirmation: run => run() } });
  });

  const subheads = () => [...panel().querySelectorAll('[data-testid^="feed-delivery-type-"]')].map(n => n.getAttribute('data-testid') + '=' + n.textContent);
  // Document order of sections, sub-headings and rows.
  const outline = () => [...panel().querySelectorAll('[data-testid^="feed-delivery-loc-"], [data-testid^="feed-delivery-type-"], [data-testid^="feed-delivery-row-"]')].map(n => n.getAttribute('data-testid'));

  it('B1: sections by location with a feed-type sub-heading in each (also a one-type section and No location); no From select', () => {
    expect(outline()).toEqual([
      'feed-delivery-loc-' + BARN, 'feed-delivery-type-' + BARN + '-' + HAY, 'feed-delivery-row-' + BARN + '-' + B1, 'feed-delivery-row-' + BARN + '-' + B2,
      'feed-delivery-loc-' + PAD, 'feed-delivery-type-' + PAD + '-' + HAY, 'feed-delivery-row-' + PAD + '-' + B1,
      'feed-delivery-loc-none', 'feed-delivery-type-none-' + SIL, 'feed-delivery-row-none-' + B3,
    ]);
    expect(subheads()).toEqual([
      'feed-delivery-type-' + BARN + '-' + HAY + '=Hay', 'feed-delivery-type-' + PAD + '-' + HAY + '=Hay', 'feed-delivery-type-none-' + SIL + '=Silage',
    ]);
    expect(q('feed-delivery-row-' + PAD + '-' + B1).textContent).toContain('Hay · 40 Round bales');
    expect(q('feed-delivery-row-none-' + B3).textContent).toContain('10 Tons');
    expect(panel().querySelector('[data-testid^="feed-delivery-source-"]')).toBeNull();
    expect(panel().textContent).not.toContain('Spoiled');
  });

  it('B1a: two feed types at one location give two sub-headings, Baleage then Hay; batches A to Z; no feed type is Other, last', () => {
    document.body.replaceChildren();
    const BAL = '00000000-0000-0000-0000-00000000b0f3';
    const B6 = '00000000-0000-0000-0000-00000000b0b6';
    const B7 = '00000000-0000-0000-0000-00000000b0b7';
    add('feedTypes', FeedTypeEntity.create({ id: BAL, name: 'Baleage', operationId: OP, category: 'forage', unit: 'bale' }), FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
    add('batches', BatchEntity.create({ id: B6, name: 'Baleage roll', feedTypeId: BAL, unit: 'bale', quantity: 12, remaining: 12, operationId: OP, weightPerUnitKg: 20, dmPct: 85 }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
    add('batchLocationBalances', BalanceEntity.create({ batchId: B6, locationId: BARN, quantity: 12, operationId: OP }), BalanceEntity.validate, BalanceEntity.toSupabaseShape, 'batch_location_balances');
    add('batches', BatchEntity.create({ id: B7, name: 'Mystery', feedTypeId: '00000000-0000-0000-0000-00000000b0ff', unit: 'bale', quantity: 2, remaining: 2, operationId: OP }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
    add('batchLocationBalances', BalanceEntity.create({ batchId: B7, locationId: BARN, quantity: 2, operationId: OP }), BalanceEntity.validate, BalanceEntity.toSupabaseShape, 'batch_location_balances');
    openDeliverFeedSheet({ id: EVT }, OP, { review: { bind(value) { binding = value; }, requestConfirmation: run => run() } });
    const barn = outline().slice(0, outline().indexOf('feed-delivery-loc-' + PAD));
    expect(barn).toEqual([
      'feed-delivery-loc-' + BARN,
      'feed-delivery-type-' + BARN + '-' + BAL, 'feed-delivery-row-' + BARN + '-' + B6,
      'feed-delivery-type-' + BARN + '-' + HAY, 'feed-delivery-row-' + BARN + '-' + B1, 'feed-delivery-row-' + BARN + '-' + B2,
      'feed-delivery-type-' + BARN + '-other', 'feed-delivery-row-' + BARN + '-' + B7,
    ]);
    expect(q('feed-delivery-type-' + BARN + '-other').textContent).toBe('Other');
    expect(q('feed-delivery-row-' + BARN + '-' + B6).textContent).toContain('12 Round bales');
    // Field pad and No location are unchanged.
    expect(outline().slice(outline().indexOf('feed-delivery-loc-' + PAD))).toEqual([
      'feed-delivery-loc-' + PAD, 'feed-delivery-type-' + PAD + '-' + HAY, 'feed-delivery-row-' + PAD + '-' + B1,
      'feed-delivery-loc-none', 'feed-delivery-type-none-' + SIL, 'feed-delivery-row-none-' + B3,
    ]);
  });

  it('B2: the source follows the section, and picking the batch under another place moves the line', async () => {
    q('feed-delivery-row-' + PAD + '-' + B1).click();
    q('feed-delivery-row-' + BARN + '-' + B1).click();
    expect(panel().querySelectorAll('.batch-sel.on')).toHaveLength(1);
    expect(q('feed-delivery-row-' + BARN + '-' + B1).className).toContain('on');
    q('feed-delivery-row-' + PAD + '-' + B1).click();
    expect(q('feed-delivery-row-' + BARN + '-' + B1).className).not.toContain('on');
    bump(10); // 5
    save();
    await flush();
    const [entry] = getAll('eventFeedEntries');
    expect([entry.batchId, entry.sourceLocationId, entry.quantity, entry.locationId]).toEqual([B1, PAD, 5, PASTURE]);
    expect([bal(B1, PAD), bal(B1, BARN), getById('batches', B1).remaining]).toEqual([35, 60, 95]);
  });

  it('B3: the cap is the quantity at that place', async () => {
    q('feed-delivery-row-' + PAD + '-' + B1).click();
    bump(82); // 41
    save();
    await flush();
    expect(panel().textContent).toContain(t('feed.moveTooMuch'));
    expect(getAll('eventFeedEntries')).toHaveLength(0);
    expect(bal(B1, PAD)).toBe(40);
  });

  it('B4: unplaced stock is fed with no source', async () => {
    q('feed-delivery-row-none-' + B3).click();
    bump(8); // 4
    save();
    await flush();
    const [entry] = getAll('eventFeedEntries');
    expect([entry.batchId, entry.sourceLocationId ?? null]).toEqual([B3, null]);
    expect(getById('batches', B3).remaining).toBe(6);
  });

  it('B5: the assistant binding selects the row under the line\'s place and rejects an archived batch', () => {
    expect(binding).toBeTruthy();
    const lines = binding.fields?.lines || binding.lines;
    lines.set([{ batchId: B1, qty: 2, sourceLocationId: BARN }]);
    expect(q('feed-delivery-row-' + BARN + '-' + B1).className).toContain('on');
    expect(q('feed-delivery-row-' + PAD + '-' + B1).className).not.toContain('on');
    expect(() => lines.set([{ batchId: B5, qty: 1, sourceLocationId: BARN }])).toThrow('invalid-feeding-lines');
  });
});
