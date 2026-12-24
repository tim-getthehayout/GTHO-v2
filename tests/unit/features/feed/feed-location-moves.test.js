/** @file Feed locations: Move from a By location row and Adjust at a place — golden, invariants, durability (brief OI0311 §9.A4, A6, A7). */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const forced = vi.hoisted(() => ({ failMoveValidate: false, failAdjustValidate: false }));
vi.mock('../../../../src/entities/batch-move.js', async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, validate: (r) => (forced.failMoveValidate ? { valid: false, errors: ['forced failure'] } : original.validate(r)) };
});
vi.mock('../../../../src/entities/batch-adjustment.js', async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, validate: (r) => (forced.failAdjustValidate ? { valid: false, errors: ['forced failure'] } : original.validate(r)) };
});

import { _reset, add, getAll, getById, setSyncAdapter } from '../../../../src/data/store.js';
import { renderFeedScreen } from '../../../../src/features/feed/index.js';
import { FEED_VIEW_KEY } from '../../../../src/features/feed/feed-by-location.js';
import { computeOnHandDm } from '../../../../src/calcs/stored-forage-forecast.js';
import { setLocale } from '../../../../src/i18n/i18n.js';
import en from '../../../../src/i18n/locales/en.json';
import * as OperationEntity from '../../../../src/entities/operation.js';
import * as FarmEntity from '../../../../src/entities/farm.js';
import * as LocationEntity from '../../../../src/entities/location.js';
import * as FeedTypeEntity from '../../../../src/entities/feed-type.js';
import * as BatchEntity from '../../../../src/entities/batch.js';
import * as BalanceEntity from '../../../../src/entities/batch-location-balance.js';

const OP = '00000000-0000-0000-0000-00000000c0aa';
const FARM = '00000000-0000-0000-0000-00000000c0bb';
const BARN = '00000000-0000-0000-0000-00000000c0c1';
const PAD = '00000000-0000-0000-0000-00000000c0c2';
const HAY = '00000000-0000-0000-0000-00000000c0f1';
const SIL = '00000000-0000-0000-0000-00000000c0f2';
const B1 = '00000000-0000-0000-0000-00000000c0b1';
const B2 = '00000000-0000-0000-0000-00000000c0b2';
const B3 = '00000000-0000-0000-0000-00000000c0b3';

// Fixture FA (brief §9.A): B1 100 bales 60 Barn / 40 Field pad, 20 kg and 85% DM.
const FA = {
  locations: [{ id: BARN, name: 'Barn' }, { id: PAD, name: 'Field pad' }],
  feedTypes: [{ id: HAY, name: 'Hay', unit: 'bale' }, { id: SIL, name: 'Silage', unit: 'ton' }],
  batches: [
    { id: B1, name: 'Orchard grass 2026', feedTypeId: HAY, unit: 'bale', quantity: 100, remaining: 100, totalCost: 500, includeInBudget: true },
    { id: B2, name: 'Round bales May', feedTypeId: HAY, unit: 'bale', quantity: 30, remaining: 18 },
    { id: B3, name: 'Corn silage', feedTypeId: SIL, unit: 'ton', quantity: 10, remaining: 10 },
  ],
  balances: [
    { batchId: B1, locationId: PAD, quantity: 40 },
    { batchId: B1, locationId: BARN, quantity: 60 },
    { batchId: B2, locationId: BARN, quantity: 18 },
  ],
};

function seed() {
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }), OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }), FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  for (const l of FA.locations) add('locations', LocationEntity.create({ ...l, operationId: OP, farmId: FARM, type: 'storage' }), LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  for (const f of FA.feedTypes) add('feedTypes', FeedTypeEntity.create({ ...f, operationId: OP, category: 'forage' }), FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
  for (const b of FA.batches) add('batches', BatchEntity.create({ ...b, operationId: OP, weightPerUnitKg: 20, dmPct: 85 }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
  for (const r of FA.balances) add('batchLocationBalances', BalanceEntity.create({ ...r, operationId: OP }), BalanceEntity.validate, BalanceEntity.toSupabaseShape, 'batch_location_balances');
}
const q = (id) => document.querySelector('[data-testid="' + id + '"]');
function mount() {
  const c = document.createElement('div');
  document.body.appendChild(c);
  renderFeedScreen(c);
}
const bal = (batchId, loc) => getAll('batchLocationBalances').find(r => r.batchId === batchId && r.locationId === loc)?.quantity;
const state = () => JSON.stringify({
  batches: getAll('batches'), balances: getAll('batchLocationBalances'), moves: getAll('batchMoves'), adjustments: getAll('batchAdjustments'),
});
const onHand = () => computeOnHandDm({ batches: getAll('batches'), feedTypes: getAll('feedTypes') });
const dmOf = (batchId) => onHand().facts.find(f => f.batchId === batchId).dmKg;
const FIXED = ['quantity', 'totalCost', 'dmPct', 'weightPerUnitKg', 'includeInBudget', 'unit', 'feedTypeId', 'name'];
const fixedFields = () => JSON.stringify(getAll('batches').map(b => [b.id, ...FIXED.map(k => b[k])]));

/** A6: remaining equals the sum of the balance rows for every batch that has rows. */
function expectRemainingMatchesBalances() {
  for (const b of getAll('batches')) {
    const rows = getAll('batchLocationBalances').filter(r => r.batchId === b.id);
    if (rows.length) expect(b.remaining).toBeCloseTo(rows.reduce((s, r) => s + r.quantity, 0), 9);
  }
}
function moveFromRow(rowKey, toId, { part = null } = {}) {
  q('feed-loc-move-' + rowKey).click();
  if (part != null) {
    q('batch-move-mode-part').click();
    q('batch-move-quantity').value = String(part);
  }
  q('batch-location-item-' + toId).click();
  q('batch-move-save').click();
}

describe('Move from a By location row (A4, A6, A7)', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(FEED_VIEW_KEY, 'location');
    forced.failMoveValidate = false;
    forced.failAdjustValidate = false;
    setLocale('en', en);
    _reset();
    document.body.replaceChildren();
    setSyncAdapter(null);
    seed();
  });

  it('A4 golden: Move all on B1 at Barn to Field pad; on-hand DM is 1700 kg before and after, farm total identical', async () => {
    const fixed = fixedFields();
    expect(dmOf(B1)).toBe(100 * 20 * 0.85);
    const farmBefore = onHand().dmKg;
    mount();
    moveFromRow(BARN + '-' + B1, PAD);
    await Promise.resolve(); await Promise.resolve();
    expect([bal(B1, BARN), bal(B1, PAD), getById('batches', B1).remaining]).toEqual([0, 100, 100]);
    expect(getAll('batchLocationBalances').filter(r => r.batchId === B1 && r.locationId === BARN)).toHaveLength(1);
    const moves = getAll('batchMoves');
    expect(moves).toHaveLength(1);
    expect([moves[0].fromLocationId, moves[0].toLocationId, moves[0].quantity]).toEqual([BARN, PAD, 60]);
    expect(q('feed-loc-row-' + BARN + '-' + B1)).toBeNull();
    expect(q('feed-loc-row-' + BARN + '-' + B2)).not.toBeNull();
    expect(q('feed-loc-row-' + PAD + '-' + B1).textContent).toContain('100 Round bales');
    expect(dmOf(B1)).toBe(1700);
    expect(onHand().dmKg).toBe(farmBefore);
    expect(fixedFields()).toBe(fixed);
    expectRemainingMatchesBalances();
  });

  it('A4: Move part 25 from Barn leaves Barn 35 and Field pad 65', () => {
    const fixed = fixedFields();
    mount();
    moveFromRow(BARN + '-' + B1, PAD, { part: 25 });
    expect([bal(B1, BARN), bal(B1, PAD), getById('batches', B1).remaining]).toEqual([35, 65, 100]);
    expect(getAll('batchMoves')).toHaveLength(1);
    expect(dmOf(B1)).toBe(1700);
    expect(fixedFields()).toBe(fixed);
    expectRemainingMatchesBalances();
  });

  it('A4: unplaced B3 Move all to Barn writes one balance of 10 and one move from no place', () => {
    mount();
    moveFromRow('none-' + B3, BARN);
    const rows = getAll('batchLocationBalances').filter(r => r.batchId === B3);
    expect(rows.map(r => [r.locationId, r.quantity])).toEqual([[BARN, 10]]);
    const moves = getAll('batchMoves');
    expect(moves).toHaveLength(1);
    expect([moves[0].fromLocationId, moves[0].toLocationId, moves[0].quantity]).toEqual([null, BARN, 10]);
    expect(getById('batches', B3).remaining).toBe(10);
    expectRemainingMatchesBalances();
  });

  it('A6: remaining equals the sum of the balances after every action, and a Move never changes the fixed batch fields', () => {
    const fixed = fixedFields();
    mount();
    expectRemainingMatchesBalances();
    moveFromRow(BARN + '-' + B1, PAD, { part: 10 });
    expectRemainingMatchesBalances();
    document.body.replaceChildren();
    mount();
    moveFromRow(PAD + '-' + B1, BARN);
    expectRemainingMatchesBalances();
    expect(fixedFields()).toBe(fixed);
    document.body.replaceChildren();
    mount();
    q('feed-loc-adjust-' + BARN + '-' + B2).click();
    q('batch-adjust-new-qty').value = '20';
    q('batch-adjust-save').click();
    expect(getById('batches', B2).remaining).toBe(20);
    expectRemainingMatchesBalances();
  });

  it('A7: a forced throw in the Move from a row leaves balances, moves and remaining untouched', () => {
    mount();
    const before = state();
    forced.failMoveValidate = true;
    moveFromRow(BARN + '-' + B1, PAD, { part: 25 });
    expect(state()).toBe(before);
    expect(getAll('batchMoves')).toHaveLength(0);
  });

  it('A7: a forced throw in Adjust at this place leaves the balance, remaining and adjustments untouched', () => {
    mount();
    const before = state();
    forced.failAdjustValidate = true;
    q('feed-loc-adjust-' + BARN + '-' + B1).click();
    q('batch-adjust-new-qty').value = '55';
    q('batch-adjust-save').click();
    expect(state()).toBe(before);
  });

  it('A7: Adjust at this place saves the balance, remaining and the adjustment row together', () => {
    mount();
    q('feed-loc-adjust-' + BARN + '-' + B1).click();
    q('batch-adjust-new-qty').value = '55';
    q('batch-adjust-save').click();
    expect([bal(B1, BARN), bal(B1, PAD), getById('batches', B1).remaining]).toEqual([55, 40, 95]);
    expect(getAll('batchAdjustments')).toHaveLength(1);
    expectRemainingMatchesBalances();
  });
});
