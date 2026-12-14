/** @file Design review round 2: the Adjust multi-place select (M28), its durability, and one execution key per sheet open (M27). */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const forced = vi.hoisted(() => ({ failAdjustValidate: false }));
vi.mock('../../../../src/entities/batch-adjustment.js', async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, validate: (r) => (forced.failAdjustValidate ? { valid: false, errors: ['forced failure'] } : original.validate(r)) };
});

import { _reset, add, getAll, getById, setSyncAdapter } from '../../../../src/data/store.js';
import { renderFeedScreen } from '../../../../src/features/feed/index.js';
import { FEED_VIEW_KEY } from '../../../../src/features/feed/feed-by-location.js';
import { setLocale, t } from '../../../../src/i18n/i18n.js';
import en from '../../../../src/i18n/locales/en.json';
import * as OperationEntity from '../../../../src/entities/operation.js';
import * as FarmEntity from '../../../../src/entities/farm.js';
import * as LocationEntity from '../../../../src/entities/location.js';
import * as FeedTypeEntity from '../../../../src/entities/feed-type.js';
import * as BatchEntity from '../../../../src/entities/batch.js';
import * as BalanceEntity from '../../../../src/entities/batch-location-balance.js';

const OP = '00000000-0000-0000-0000-00000000d0aa';
const FARM = '00000000-0000-0000-0000-00000000d0bb';
const BARN = '00000000-0000-0000-0000-00000000d0c1';
const PAD = '00000000-0000-0000-0000-00000000d0c2';
const HAY = '00000000-0000-0000-0000-00000000d0f1';
const B1 = '00000000-0000-0000-0000-00000000d0b1';

// B1 is stored in two places: Barn 60, Field pad 40, remaining 100.
function seed() {
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }), OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }), FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  for (const [id, name] of [[BARN, 'Barn'], [PAD, 'Field pad']]) add('locations', LocationEntity.create({ id, operationId: OP, farmId: FARM, name, type: 'storage' }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  add('feedTypes', FeedTypeEntity.create({ id: HAY, operationId: OP, name: 'Hay', category: 'forage', unit: 'bale' }), FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
  add('batches', BatchEntity.create({ id: B1, operationId: OP, feedTypeId: HAY, name: 'Orchard grass 2026', unit: 'bale', quantity: 100, remaining: 100, weightPerUnitKg: 20, dmPct: 85 }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
  for (const [locationId, quantity] of [[BARN, 60], [PAD, 40]]) add('batchLocationBalances', BalanceEntity.create({ batchId: B1, locationId, quantity, operationId: OP }), BalanceEntity.validate, BalanceEntity.toSupabaseShape, 'batch_location_balances');
}
const q = (id) => document.querySelector('[data-testid="' + id + '"]');
function mount() {
  const c = document.createElement('div');
  document.body.appendChild(c);
  renderFeedScreen(c);
}
const bal = (loc) => getAll('batchLocationBalances').find(r => r.batchId === B1 && r.locationId === loc)?.quantity;
const remaining = () => getById('batches', B1).remaining;
const state = () => JSON.stringify({ batches: getAll('batches'), balances: getAll('batchLocationBalances'), adjustments: getAll('batchAdjustments') });

/** By batch view: Adjust on the B1 card opens the sheet with the multi-place select. */
function openFromByBatch() {
  localStorage.setItem(FEED_VIEW_KEY, 'batch');
  document.body.replaceChildren();
  mount();
  q('feed-batch-adjust-' + B1).click();
  expect(q('batch-adjust-location')).not.toBeNull();
}
const settle = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
async function saveAdjust(value, place) {
  if (place) {
    q('batch-adjust-location').value = place;
    q('batch-adjust-location').dispatchEvent(new Event('change'));
  }
  q('batch-adjust-new-qty').value = String(value);
  q('batch-adjust-save').click();
  await settle();
}

describe('Adjust through the multi-place select (By batch)', () => {
  beforeEach(() => {
    localStorage.clear();
    forced.failAdjustValidate = false;
    setLocale('en', en);
    _reset();
    document.body.replaceChildren();
    setSyncAdapter(null);
    seed();
  });

  it('M28: picking Field pad applies the change at Field pad only', async () => {
    openFromByBatch();
    await saveAdjust(95, PAD);
    expect([bal(BARN), bal(PAD), remaining()]).toEqual([60, 35, 95]);
    const adjs = getAll('batchAdjustments');
    expect(adjs).toHaveLength(1);
    expect([adjs[0].previousQty, adjs[0].newQty, adjs[0].delta]).toEqual([100, 95, -5]);
  });

  it('a forced throw in the multi-place Adjust leaves the balances, remaining and adjustments untouched', async () => {
    openFromByBatch();
    const before = state();
    forced.failAdjustValidate = true;
    await saveAdjust(95, PAD);
    expect(state()).toBe(before);
    expect([bal(BARN), bal(PAD), remaining()]).toEqual([60, 40, 100]);
    expect(getAll('batchAdjustments')).toHaveLength(0);
  });
});

describe('one execution key per Adjust sheet open (M27)', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(FEED_VIEW_KEY, 'location');
    forced.failAdjustValidate = false;
    setLocale('en', en);
    _reset();
    document.body.replaceChildren();
    setSyncAdapter(null);
    seed();
    mount();
  });

  it('two Adjust at a place saves from two sheet opens write two rows and the right final balance', async () => {
    q('feed-loc-adjust-' + BARN + '-' + B1).click();
    await saveAdjust(55);
    expect([bal(BARN), bal(PAD), remaining()]).toEqual([55, 40, 95]);
    q('feed-loc-adjust-' + BARN + '-' + B1).click();
    expect(q('batch-adjust-new-qty').value).toBe('55');
    await saveAdjust(50);
    expect([bal(BARN), bal(PAD), remaining()]).toEqual([50, 40, 90]);
    const adjs = getAll('batchAdjustments');
    expect(adjs).toHaveLength(2);
    expect(adjs.map(a => [a.previousQty, a.newQty]).sort((a, b) => b[0] - a[0])).toEqual([[100, 95], [95, 90]]);
  });

  it('a refused amount then a corrected save in the same sheet writes once', async () => {
    q('feed-loc-adjust-' + BARN + '-' + B1).click();
    await saveAdjust(-1);
    expect(q('batch-adjust-status').textContent).toBe(t('validation.quantityNonNegative'));
    expect(getAll('batchAdjustments')).toHaveLength(0);
    expect([bal(BARN), remaining()]).toEqual([60, 100]);
    await saveAdjust(55);
    expect([bal(BARN), bal(PAD), remaining()]).toEqual([55, 40, 95]);
    expect(getAll('batchAdjustments')).toHaveLength(1);
  });
});
