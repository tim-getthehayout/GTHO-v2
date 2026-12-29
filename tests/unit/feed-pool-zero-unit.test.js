/** Empty-pool unit memory, zero-reading stamps, edit replay, and checkbox gap.
 * Brief session_briefs/FEED_POOL_ZERO_UNIT_FIX_2026-12-25.md. */
import { readFileSync } from 'node:fs';
import { readMainCssSource } from '../helpers/main-css-source.js';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import '../../src/calcs/core.js';
import { replayFeedPools, poolKey, poolReading, poolDisplayMode, poolConversion } from '../../src/calcs/feed-pools.js';
import { rowInstant } from '../../src/utils/date-utils.js';
import { writePoolCheck, unchangedPoolCheck, liveFeedPools, inventoryPoolSnapshot } from '../../src/features/feed/pool-ledger.js';
import { renderPoolCheckForm, renderPoolTransferForm } from '../../src/features/feed/pool-forms.js';
import { openFeedCheckSheet } from '../../src/features/feed/check.js';
import { openEditFeedCheckDialog } from '../../src/features/events/edit-feed-check.js';
import { openCloseEventSheet } from '../../src/features/events/close.js';
import { openSubmoveCloseSheet } from '../../src/features/events/submove.js';
import { openMoveWizard } from '../../src/features/events/move-wizard.js';
import { openMoveFeedOutSheet } from '../../src/features/events/move-feed-out.js';
import { findPriorWindowsToEnd, applyPriorWindowEnds } from '../../src/features/events/prior-window-offer.js';
import { getAll, getById, update } from '../../src/data/store.js';
import { resetForms, seed, fill, button, OP, FARM } from './manual-entry-helpers.js';
import * as Type from '../../src/entities/feed-type.js';
import * as Batch from '../../src/entities/batch.js';
import * as EventEntity from '../../src/entities/event.js';
import * as Location from '../../src/entities/location.js';
import * as PW from '../../src/entities/event-paddock-window.js';
import * as Entry from '../../src/entities/event-feed-entry.js';
import * as Check from '../../src/entities/event-feed-check.js';
import * as Item from '../../src/entities/event-feed-check-item.js';
import * as Group from '../../src/entities/group.js';
import * as Animal from '../../src/entities/animal.js';
import * as Membership from '../../src/entities/animal-group-membership.js';
import * as GW from '../../src/entities/event-group-window.js';

const key = poolKey({ eventId: 'e', locationId: 'p', feedTypeId: 'hay' });
const types = [{ id: 'hay', unit: 'bale' }];
const delivery = (id, date, time, q, w, dm, unit = 'bale', over = {}) => ({
  id, eventId: 'e', locationId: 'p', feedTypeId: 'hay', kind: 'inventory_feeding', entryType: 'delivery',
  date, time, quantity: q, unitSnapshot: unit, weightPerUnitKgSnapshot: w, dmPctSnapshot: dm, ...over,
});
const check = (id, date, time, over = {}) => ({ id, eventId: 'e', date, time, createdAt: '', ...over });
const item = (id, q, over = {}) => ({
  id: 'i' + id, feedCheckId: id, locationId: 'p', feedTypeId: 'hay', batchId: null,
  remainingQuantity: q, unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 86, ...over,
});
const arith = pool => ({ q: pool.q, m: pool.m, d: pool.d, massBased: pool.massBased, estimate: pool.estimate, unit: pool.unit });

function stocked() {
  return {
    eventId: 'e', feedTypes: types, checks: [], items: [],
    entries: [delivery('a', '2026-11-05', '10:00', 2, 400, 80), delivery('b', '2026-11-05', '11:00', 2, 600, 90)],
  };
}

describe('feed pool display memory', () => {
  it('keeps a count unit after a zero reading without changing arithmetic fields', () => {
    const input = stocked();
    const before = replayFeedPools(input).get(key);
    expect(arith(before)).toEqual({ q: 4, m: 2000, d: 1720, massBased: false, estimate: true, unit: 'bale' });
    input.checks = [check('z', '2026-11-06', '09:00')];
    input.items = [item('z', 0, { unitSnapshot: null, weightPerUnitKgSnapshot: null, dmPctSnapshot: null })];
    const pool = replayFeedPools(input).get(key);
    expect(arith(pool)).toEqual({ q: 0, m: 0, d: 0, massBased: false, estimate: false, unit: null });
    expect(pool.massBased || !pool.unit ? null : pool.q).toBeNull();
    expect(poolDisplayMode(pool)).toEqual({ massBased: false, unit: 'bale' });
  });

  it('keeps mass mode after empty, and a later delivery starts a fresh unit mode', () => {
    const input = stocked();
    input.entries[1].unitSnapshot = 'flake';
    expect(replayFeedPools(input).get(key)).toMatchObject({ q: 2000, m: 2000, d: 1720, massBased: true, unit: 'kg' });
    input.checks = [check('z', '2026-11-06', '09:00')];
    input.items = [{ ...poolReading(replayFeedPools(input).get(key), 0, 'kg'), feedCheckId: 'z' }];
    const emptied = replayFeedPools(input).get(key);
    expect(arith(emptied)).toEqual({ q: 0, m: 0, d: 0, massBased: false, estimate: false, unit: null });
    expect(poolDisplayMode(emptied)).toEqual({ massBased: true, unit: 'kg' });
    input.entries.push(delivery('f', '2026-11-09', '09:00', 1, 500, 85));
    const again = replayFeedPools(input).get(key);
    expect(arith(again)).toEqual({ q: 1, m: 500, d: 425, massBased: false, estimate: false, unit: 'bale' });
    expect(poolDisplayMode(again)).toEqual({ massBased: false, unit: 'bale' });
  });

  it('remembers the unit when removals empty the pool', () => {
    const input = stocked();
    input.entries.push(delivery('out', '2026-11-06', '09:00', 4, 500, 86, 'bale', { entryType: 'removal', kind: 'pool_removal' }));
    const pool = replayFeedPools(input).get(key);
    expect(arith(pool)).toEqual({ q: 0, m: 0, d: 0, massBased: false, estimate: false, unit: null });
    expect(poolDisplayMode(pool).unit).toBe('bale');
  });

  it('uses the feed type unit for a never-stocked pool, and a bare null when that is missing', () => {
    const zero = item('z', 0, { unitSnapshot: null, weightPerUnitKgSnapshot: null, dmPctSnapshot: null });
    const input = { eventId: 'e', entries: [], checks: [check('z', '2026-11-06', '09:00')], items: [zero], feedTypes: types };
    const pool = replayFeedPools(input).get(key);
    expect(pool.q).toBe(0);
    expect(pool.unit).toBeNull();
    expect(poolDisplayMode(pool)).toEqual({ massBased: false, unit: 'bale' });
    expect(poolReading(pool, 0)).toMatchObject({ unitSnapshot: 'bale', weightPerUnitKgSnapshot: null, dmPctSnapshot: null, remainingQuantity: 0 });
    const bare = replayFeedPools({ ...input, feedTypes: [{ id: 'hay' }] }).get(key);
    expect(poolDisplayMode(bare)).toEqual({ massBased: false, unit: null });
    expect(poolReading(bare, 0).unitSnapshot).toBeNull();
  });

  it('stamps a zero on a stocked pool with the live unit and null weight and DM, and leaves a positive reading unchanged', () => {
    const pool = replayFeedPools(stocked()).get(key);
    expect(poolReading(pool, 0)).toEqual({
      feedTypeId: 'hay', locationId: 'p', batchId: null,
      unitSnapshot: 'bale', weightPerUnitKgSnapshot: null, dmPctSnapshot: null, remainingQuantity: 0,
    });
    expect(poolReading(pool, 2)).toMatchObject({ unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 86, remainingQuantity: 2 });
    expect(poolConversion(pool)).toMatchObject({ unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 86 });
    const emptied = replayFeedPools({ ...stocked(), checks: [check('z', '2026-11-06', '09:00')], items: [item('z', 0, { unitSnapshot: null, weightPerUnitKgSnapshot: null, dmPctSnapshot: null })] }).get(key);
    expect(() => poolReading(emptied, 1, 'bale')).toThrow('conversion');
    expect(() => poolReading(pool, 9, 'bale')).toThrow('exceeds available feed');
  });

  it('ignores the stored unit on a zero child and keeps a same-stamp delivery after the check', () => {
    const early = delivery('a', '2026-11-05', '09:00', 2, 500, 86);
    const same = delivery('b', '2026-11-05', '10:00', 1, 500, 86);
    const header = check('c', '2026-11-05', '10:00');
    const input = { eventId: 'e', feedTypes: types, entries: [early, same], checks: [header], items: [item('c', 0, { unitSnapshot: 'flake', weightPerUnitKgSnapshot: null, dmPctSnapshot: null })] };
    const cut = { stamp: rowInstant(header.date, header.time), order: 1, residual: false, createdAt: '', id: header.id };
    const before = replayFeedPools(input, { beforeRecord: cut, excludeCheckId: header.id }).get(key);
    expect(arith(before)).toMatchObject({ q: 2, m: 1000, unit: 'bale', massBased: false });
    const after = replayFeedPools(input).get(key);
    expect(after.q).toBe(1);
    expect(poolDisplayMode(after).unit).toBe('bale');
    const ignored = replayFeedPools({ ...input, items: [item('c', 0, { unitSnapshot: null, weightPerUnitKgSnapshot: null, dmPctSnapshot: null })] }).get(key);
    expect(arith(ignored)).toEqual(arith(after));
  });
});

const HAY = 'hay';
const F1 = 'f1';
const F5 = 'f5';

function world(units, { mass = false, second = true } = {}) {
  resetForms(units);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  seed('feedTypes', Type, { id: HAY, name: 'Round bale- Grass', category: 'hay', unit: 'bale' });
  seed('locations', Location, { id: F1, farmId: FARM, name: 'F - 1', type: 'land', landUse: 'pasture' });
  seed('locations', Location, { id: F5, farmId: FARM, name: 'F - 5', type: 'land', landUse: 'pasture' });
  seed('locations', Location, { id: 'shed', farmId: FARM, name: 'Shed', type: 'storage' });
  const event = seed('events', EventEntity, { id: 'e', farmId: FARM });
  seed('eventPaddockWindows', PW, { id: 'pw1', eventId: 'e', locationId: F1, dateOpened: '2026-11-01' });
  seed('eventPaddockWindows', PW, { id: 'pw5', eventId: 'e', locationId: F5, dateOpened: '2026-11-01' });
  const batch = seed('batches', Batch, { id: 'b', name: 'Hay', feedTypeId: HAY, unit: mass ? 'flake' : 'bale', weightPerUnitKg: 500, dmPct: 80, quantity: 10, remaining: 8 });
  const snap = inventoryPoolSnapshot(batch);
  seed('eventFeedEntries', Entry, { id: 'fed-1', eventId: 'e', locationId: F1, batchId: 'b', date: '2026-11-05', time: '08:00', quantity: 1, ...snap });
  if (second) seed('eventFeedEntries', Entry, { id: 'fed-5', eventId: 'e', locationId: F5, batchId: 'b', date: '2026-11-05', time: '08:00', quantity: mass ? 2 : 2, ...snap, ...(mass ? { unitSnapshot: 'flake' } : {}) });
  return event;
}

function cardBits(root, loc) {
  const input = root.querySelector(`[data-testid="pool-remaining-${HAY}-${loc}"]`);
  const card = input.closest('[data-testid="pool-card"]');
  return { input, card, span: card.querySelector('span[data-unit]'), hint: card.querySelector('p.form-hint') };
}

describe('feed pool check and edit screens', () => {
  beforeEach(() => { document.body.replaceChildren(); });

  it.each(['imperial', 'metric'])('shows an emptied count pool as Round bales and leaves a stocked pool unchanged (%s)', (units) => {
    const event = world(units);
    const id = writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', readings: [{ locationId: F5, feedTypeId: HAY, remainingQuantity: 0, unit: 'bale' }] });
    openFeedCheckSheet(event, OP);
    const panel = document.querySelector('#feed-check-sheet-panel');
    expect(panel.querySelector('h3').textContent).toBe('Feed pool check');
    const stockedCard = cardBits(panel, F1);
    expect(panel.querySelector(`[data-testid="pool-remaining-${HAY}-${F5}"]`)).toBeNull();
    expect(stockedCard.hint.textContent).toBe('1 Round bale');
    expect(stockedCard.span.textContent).toBe('Round bale');
    expect(stockedCard.span.dataset.unit).toBe('bale');
    expect(stockedCard.input.value).toBe('1');
    expect(panel.textContent).not.toContain('0 kg');
    const header = getById('eventFeedChecks', id);
    const row = getAll('eventFeedCheckItems').find(itemRow => itemRow.feedCheckId === id);
    openEditFeedCheckDialog(header, row, event, OP);
    const edit = document.querySelector('#edit-fc-panel');
    const emptyCard = cardBits(edit, F5);
    expect(emptyCard.hint.textContent).toBe('0 Round bales');
    expect(emptyCard.span.textContent).toBe('Round bale');
    expect(emptyCard.span.dataset.unit).toBe('bale');
    expect(emptyCard.input.value).toBe('0');
    expect(edit.textContent).not.toContain('0 kg');
  });

  it.each(['imperial', 'metric'])('shows an emptied mass pool in the farm weight unit (%s)', (units) => {
    const event = world(units, { mass: true, second: false });
    const id = writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', readings: [{ locationId: F1, feedTypeId: HAY, remainingQuantity: 0, unit: 'kg' }] });
    openFeedCheckSheet(event, OP);
    const panel = document.querySelector('#feed-check-sheet-panel');
    expect(panel.textContent).toContain('No feed pools have hay left at this time.');
    expect(button(panel, 'Save').disabled).toBe(true);
    expect(panel.querySelector(`[data-testid="pool-remaining-${HAY}-${F1}"]`)).toBeNull();
    const header = getById('eventFeedChecks', id);
    const row = getAll('eventFeedCheckItems').find(itemRow => itemRow.feedCheckId === id);
    openEditFeedCheckDialog(header, row, event, OP);
    const emptyCard = cardBits(document.querySelector('#edit-fc-panel'), F1);
    expect(emptyCard.hint.textContent).toBe(units === 'imperial' ? '0 lb' : '0 kg');
    expect(emptyCard.span.textContent).toBe(units === 'imperial' ? 'lb' : 'kg');
    expect(emptyCard.span.dataset.unit).toBe('kg');
    expect(emptyCard.span.textContent).not.toBe('Round bale');
  });

  it.each(['imperial', 'metric'])('edits a zero row with no stored unit from history and does not rewrite it (%s)', (units) => {
    const event = world(units, { second: false });
    const header = seed('eventFeedChecks', Check, { id: 'old-zero', eventId: 'e', date: '2026-11-06', time: '09:00' });
    const row = seed('eventFeedCheckItems', Item, {
      id: 'old-zero-item', feedCheckId: header.id, locationId: F1, feedTypeId: HAY, batchId: null,
      remainingQuantity: 0, unitSnapshot: null, weightPerUnitKgSnapshot: null, dmPctSnapshot: null,
    });
    const before = JSON.stringify(getAll('eventFeedCheckItems'));
    openEditFeedCheckDialog(header, row, event, OP);
    const panel = document.querySelector('#edit-fc-panel');
    expect(panel.querySelector('h3').textContent).toBe('Edit feed pool observation');
    const bits = cardBits(panel, F1);
    expect(bits.input.value).toBe('0');
    expect(bits.hint.textContent).toBe('0 Round bales');
    expect(bits.span.textContent).toBe('Round bale');
    expect(bits.span.dataset.unit).toBe('bale');
    expect(panel.textContent).not.toContain('3 Round bales');
    fill(panel, '[data-testid="pool-time"]', '09:00');
    button(panel, 'Save').click();
    expect(panel.querySelector('.auth-error').textContent).toBe('');
    expect(JSON.stringify(getAll('eventFeedCheckItems'))).toBe(before);
    expect(getById('eventFeedCheckItems', 'old-zero-item').unitSnapshot).toBeNull();
  });

  it('edits the first zero after stock as 0 in the pre-check unit', () => {
    const event = world('imperial', { second: false });
    update('eventFeedEntries', 'fed-1', { quantity: 3 }, Entry.validate, Entry.toSupabaseShape, 'event_feed_entries');
    const header = seed('eventFeedChecks', Check, { id: 'first-zero', eventId: 'e', date: '2026-11-06', time: '09:00' });
    const row = seed('eventFeedCheckItems', Item, {
      id: 'first-zero-item', feedCheckId: header.id, locationId: F1, feedTypeId: HAY, batchId: null,
      remainingQuantity: 0, unitSnapshot: null, weightPerUnitKgSnapshot: null, dmPctSnapshot: null,
    });
    openEditFeedCheckDialog(header, row, event, OP);
    const bits = cardBits(document.querySelector('#edit-fc-panel'), F1);
    expect(bits.input.value).toBe('0');
    expect(bits.hint.textContent).toBe('0 Round bales');
    expect(bits.span.dataset.unit).toBe('bale');
    expect(bits.hint.textContent).not.toContain('3 Round bales');
  });

  it('keeps a residual quantity and its unit on an edited zero check', () => {
    const event = world('metric', { second: false });
    const id = writePoolCheck({
      operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00',
      readings: [{ locationId: F1, feedTypeId: HAY, remainingQuantity: 1, unit: 'bale', residual: true }],
    });
    const header = getById('eventFeedChecks', id);
    const row = getAll('eventFeedCheckItems').find(itemRow => itemRow.feedCheckId === id);
    openEditFeedCheckDialog(header, row, event, OP);
    const panel = document.querySelector('#edit-fc-panel');
    const bits = cardBits(panel, F1);
    expect(bits.input.value).toBe('1');
    expect(panel.querySelector(`[data-testid="pool-residual-${HAY}-${F1}"]`).checked).toBe(true);
    expect(bits.hint.textContent).toContain('1 Round bale');
    expect(bits.span.dataset.unit).toBe('bale');
    expect(bits.span.textContent).toBe('Round bale');
  });

  it('refreshes from the same canonical unit and clears only when that unit changes', () => {
    const event = world('imperial', { mass: true, second: false });
    openFeedCheckSheet(event, OP);
    const panel = document.querySelector('#feed-check-sheet-panel');
    const bits = cardBits(panel, F1);
    expect(bits.span.dataset.unit).toBe('kg');
    expect(bits.span.textContent).toBe('lb');
    const amount = bits.input.value;
    fill(panel, '[data-testid="pool-time"]', '11:00');
    expect(bits.input.value).toBe(amount);
    expect(bits.span.dataset.unit).toBe('kg');
    expect(panel.querySelector('.auth-error').textContent).toBe('');
    seed('eventFeedEntries', Entry, {
      id: 'fed-flake', eventId: 'e', locationId: F1, batchId: 'b', date: '2026-11-05', time: '12:00', quantity: 1,
      feedTypeId: HAY, kind: 'inventory_feeding', unitSnapshot: 'bale', weightPerUnitKgSnapshot: 500, dmPctSnapshot: 80,
    });
    const header = seed('eventFeedChecks', Check, { id: 'mid', eventId: 'e', date: '2026-11-05', time: '09:00' });
    const row = seed('eventFeedCheckItems', Item, {
      id: 'mid-item', feedCheckId: header.id, locationId: F1, feedTypeId: HAY, batchId: null,
      remainingQuantity: 1, unitSnapshot: 'kg', weightPerUnitKgSnapshot: 1, dmPctSnapshot: 80,
    });
    document.body.replaceChildren();
    openEditFeedCheckDialog(header, row, event, OP);
    const edit = document.querySelector('#edit-fc-panel');
    const edited = cardBits(edit, F1);
    expect(edited.input.value).toBe('2.2');
    expect(edited.span.dataset.unit).toBe('kg');
    fill(edit, '[data-testid="pool-date"]', '2026-11-04', 'change');
    expect(edited.input.value).toBe('');
    expect(edited.span.dataset.unit).toBe('bale');
    expect(edited.span.textContent).toBe('Round bale');
    expect(edit.querySelector('.auth-error').textContent).toContain('displayed unit');
  });
});

describe('pool ledger zero stamps and no-op edits', () => {
  beforeEach(() => { document.body.replaceChildren(); });

  it('stores the derived unit and null weight and DM when saving 0 on an empty pool', () => {
    world('imperial');
    writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', readings: [{ locationId: F5, feedTypeId: HAY, remainingQuantity: 0, unit: 'bale' }] });
    const first = getAll('eventFeedCheckItems').find(row => row.locationId === F5);
    expect(first).toMatchObject({ remainingQuantity: 0, unitSnapshot: 'bale', weightPerUnitKgSnapshot: null, dmPctSnapshot: null });
    writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-07', time: '09:00', readings: [{ locationId: F5, feedTypeId: HAY, remainingQuantity: 0, unit: 'bale' }] });
    const second = getAll('eventFeedCheckItems').find(row => row.feedCheckId !== first.feedCheckId && row.locationId === F5);
    expect(second).toMatchObject({ remainingQuantity: 0, unitSnapshot: 'bale', weightPerUnitKgSnapshot: null, dmPctSnapshot: null });
    expect(() => writePoolCheck({
      operationId: OP, eventId: 'e', date: '2026-11-08', time: '09:00',
      readings: [{ locationId: F5, feedTypeId: HAY, remainingQuantity: 1, unit: 'bale' }],
    })).toThrow('conversion');
    expect(getAll('eventFeedChecks')).toHaveLength(2);
  });

  it('leaves a legacy null unit_snapshot row untouched and still refuses a later-observation conflict', () => {
    world('metric', { second: false });
    const header = seed('eventFeedChecks', Check, { id: 'legacy-zero', eventId: 'e', date: '2026-11-06', time: '09:00' });
    seed('eventFeedCheckItems', Item, {
      id: 'legacy-zero-item', feedCheckId: header.id, locationId: F1, feedTypeId: HAY, batchId: null,
      remainingQuantity: 0, unitSnapshot: null, weightPerUnitKgSnapshot: null, dmPctSnapshot: null,
    });
    const before = JSON.stringify(getAll('eventFeedCheckItems'));
    const args = {
      operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', checkId: header.id,
      readings: [{ locationId: F1, feedTypeId: HAY, remainingQuantity: 0, unit: 'bale' }],
    };
    expect(unchangedPoolCheck(args)).toBe(true);
    expect(writePoolCheck(args)).toBe(header.id);
    expect(JSON.stringify(getAll('eventFeedCheckItems'))).toBe(before);

    const stockedId = writePoolCheck({
      operationId: OP, eventId: 'e', date: '2026-11-05', time: '10:00',
      readings: [{ locationId: F1, feedTypeId: HAY, remainingQuantity: 1, unit: 'bale' }],
    });
    writePoolCheck({
      operationId: OP, eventId: 'e', date: '2026-11-05', time: '12:00',
      readings: [{ locationId: F1, feedTypeId: HAY, remainingQuantity: 1, unit: 'bale' }],
    });
    const kept = JSON.stringify(getAll('eventFeedCheckItems'));
    expect(() => writePoolCheck({
      operationId: OP, eventId: 'e', date: '2026-11-05', time: '10:00', checkId: stockedId,
      readings: [{ locationId: F1, feedTypeId: HAY, remainingQuantity: 0, unit: 'bale' }],
    })).toThrow('later observation');
    expect(JSON.stringify(getAll('eventFeedCheckItems'))).toBe(kept);
  });
});

describe('close, sub-move, wizard, move, and prior-window pool lines', () => {
  beforeEach(() => { document.body.replaceChildren(); });

  it('lists a zero pool on close and sub-move in the hay unit', () => {
    const event = world('imperial');
    writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', readings: [{ locationId: F5, feedTypeId: HAY, remainingQuantity: 0, unit: 'bale' }] });
    openCloseEventSheet(event, OP);
    const closePanel = document.querySelector('#close-event-sheet-panel');
    expect(closePanel.textContent).toContain('Delivered: 0 Round bales');
    expect(closePanel.textContent).toContain('Delivered: 1 Round bale');
    expect(closePanel.textContent).not.toContain('0 kg');
    openSubmoveCloseSheet(getById('eventPaddockWindows', 'pw5'), OP);
    const sub = document.querySelector('#submove-close-sheet-panel');
    expect(sub.textContent).toContain('Delivered: 0 Round bales');
    expect(sub.textContent).not.toContain('0 kg');
  });

  it('labels a mass-mode Move feed amount in lb and keeps the payload unit canonical', () => {
    const event = world('imperial', { mass: true, second: false });
    openMoveFeedOutSheet(event, OP, FARM, { preselectFeedTypeId: HAY, preselectLocationId: F1 });
    const panel = document.querySelector('#move-feed-out-panel');
    expect(panel.textContent).toContain('Amount to move (lb)');
    expect(panel.textContent).not.toContain('Amount to move (kg)');
    expect(panel.textContent).not.toContain('(Round bale)');
    fill(panel, '[data-testid="pool-date"]', '2026-11-06', 'change');
    fill(panel, '[data-testid="pool-time"]', '09:00');
    fill(panel, `[data-testid="pool-remaining-${HAY}-${F1}"]`, '400');
    fill(panel, `[data-testid="pool-move-${HAY}-${F1}"]`, '100');
    fill(panel, '[data-testid="pool-destination"]', 'storage|shed', 'change');
    button(panel, 'Save').click();
    expect(panel.querySelector('.auth-error').textContent).toBe('');
    const removal = getAll('eventFeedEntries').find(row => row.kind === 'pool_removal');
    expect(removal.unitSnapshot).toBe('kg');
  });

  it('skips a zero pool in the move wizard and shows lb for a mass pool', () => {
    const event = world('imperial');
    writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', readings: [{ locationId: F5, feedTypeId: HAY, remainingQuantity: 0, unit: 'bale' }] });
    update('locations', F1, { type: 'confinement' }, Location.validate, Location.toSupabaseShape, 'locations');
    update('locations', F5, { type: 'confinement' }, Location.validate, Location.toSupabaseShape, 'locations');
    seed('locations', Location, { id: 'p3', farmId: FARM, name: 'P3', type: 'confinement' });
    seed('groups', Group, { id: 'g', farmId: FARM, name: 'Herd' });
    seed('animals', Animal, { id: 'cow', tagNum: '1', sex: 'F', dateBorn: '2024-01-01', active: true });
    seed('animalGroupMemberships', Membership, { animalId: 'cow', groupId: 'g', dateJoined: '2026-11-01' });
    seed('eventGroupWindows', GW, { id: 'gw', eventId: 'e', groupId: 'g', dateJoined: '2026-11-01', headCount: 1, avgWeightKg: 500 });
    openMoveWizard(event, OP, FARM);
    document.querySelector('[data-testid="move-wizard-dest-new"]').click();
    document.querySelector('[data-testid="move-wizard-step-1-next"]').click();
    document.querySelector('[data-testid="location-picker-item-p3"]').click();
    document.querySelector('[data-testid="move-wizard-step-2-next"]').click();
    const panel = document.querySelector('#move-wizard-sheet-panel');
    expect(panel.querySelector(`[data-testid="move-wizard-residual-input-${HAY}-${F5}"]`)).toBeNull();
    expect(panel.querySelector(`[data-testid="move-wizard-remaining-hint-${HAY}-${F1}"]`).textContent).toContain('Round bale');
    expect(panel.textContent).not.toContain('0 kg');
    document.body.replaceChildren();
    resetForms('imperial');
    const massEvent = world('imperial', { mass: true, second: false });
    update('locations', F1, { type: 'confinement' }, Location.validate, Location.toSupabaseShape, 'locations');
    seed('locations', Location, { id: 'p3', farmId: FARM, name: 'P3', type: 'confinement' });
    seed('groups', Group, { id: 'g', farmId: FARM, name: 'Herd' });
    seed('animals', Animal, { id: 'cow', tagNum: '1', sex: 'F', dateBorn: '2024-01-01', active: true });
    seed('animalGroupMemberships', Membership, { animalId: 'cow', groupId: 'g', dateJoined: '2026-11-01' });
    seed('eventGroupWindows', GW, { id: 'gw', eventId: massEvent.id, groupId: 'g', dateJoined: '2026-11-01', headCount: 1, avgWeightKg: 500 });
    openMoveWizard(massEvent, OP, FARM);
    document.querySelector('[data-testid="move-wizard-dest-new"]').click();
    document.querySelector('[data-testid="move-wizard-step-1-next"]').click();
    document.querySelector('[data-testid="location-picker-item-p3"]').click();
    document.querySelector('[data-testid="move-wizard-step-2-next"]').click();
    const massPanel = document.querySelector('#move-wizard-sheet-panel');
    expect(massPanel.textContent).toContain('(lb)');
    expect(massPanel.textContent).not.toContain('(kg)');
    expect(massPanel.textContent).not.toContain('0 kg');
  });

  it('stamps a prior-window close reading with the derived unit', () => {
    world('imperial', { second: false });
    seed('groups', Group, { id: 'g', farmId: FARM, name: 'Herd' });
    seed('animals', Animal, { id: 'cow', tagNum: '1', sex: 'F', dateBorn: '2024-01-01', active: true });
    seed('animalGroupMemberships', Membership, { animalId: 'cow', groupId: 'g', dateJoined: '2026-11-01' });
    const gw = seed('eventGroupWindows', GW, { id: 'gw', eventId: 'e', groupId: 'g', dateJoined: '2026-11-01', headCount: 1, avgWeightKg: 500 });
    writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', readings: [{ locationId: F1, feedTypeId: HAY, remainingQuantity: 0, unit: 'bale' }] });
    const priors = findPriorWindowsToEnd({ groupIds: ['g'], startDate: '2026-11-10', startTime: '08:00' });
    expect(priors.map(row => row.id)).toContain(gw.id);
    applyPriorWindowEnds(priors.filter(row => row.id === gw.id), '2026-11-10', '08:00', { operationId: OP });
    const closeItem = getAll('eventFeedCheckItems').find(row => row.remainingQuantity === 0 && getById('eventFeedChecks', row.feedCheckId)?.isCloseReading);
    expect(closeItem).toMatchObject({ unitSnapshot: 'bale', weightPerUnitKgSnapshot: null, dmPctSnapshot: null, locationId: F1 });
  });
});

describe('checkbox gap', () => {
  beforeEach(() => { document.body.replaceChildren(); });

  it('puts at least 4px between each pool checkbox and its label', () => {
    expect(readMainCssSource()).toMatch(/--space-2:\s*4px/);
    const event = world('imperial');
    const panel = document.createElement('div');
    document.body.append(panel);
    renderPoolCheckForm(panel, event, OP, {});
    const select = panel.querySelector(`[data-testid="pool-select-${HAY}-${F1}"]`).closest('label');
    const residual = panel.querySelector(`[data-testid="pool-residual-${HAY}-${F1}"]`).closest('label');
    for (const label of [select, residual]) {
      expect(label.style.display).toBe('flex');
      expect(label.style.alignItems).toBe('center');
      expect(label.style.gap).toBe('var(--space-2)');
    }
    expect(residual.style.marginTop).toBe('var(--space-3)');
    expect(residual.previousElementSibling.tagName).toBe('SPAN');
    const move = document.createElement('div');
    document.body.append(move);
    renderPoolTransferForm(move, event, OP, {});
    const moveLabel = move.querySelector(`[data-testid="pool-select-${HAY}-${F1}"]`).closest('label');
    expect(moveLabel.style.display).toBe('flex');
    expect(moveLabel.style.alignItems).toBe('center');
    expect(moveLabel.style.gap).toBe('var(--space-2)');
  });
});

describe('imperial mass-mode inputs use the farm weight unit', () => {
  beforeEach(() => { document.body.replaceChildren(); });

  const lbOf = kg => kg * 2.20462;
  const displayLb = kg => {
    const shown = lbOf(kg);
    const dp = Math.abs(shown) > 0 && Math.abs(shown) < 10 ? 1 : 0;
    return shown.toFixed(dp);
  };

  it.each(['imperial', 'metric'])('shows a stocked mass pool input in the farm weight unit on Feed pool check (%s)', (units) => {
    const event = world(units, { mass: true, second: false });
    openFeedCheckSheet(event, OP);
    const panel = document.querySelector('#feed-check-sheet-panel');
    const bits = cardBits(panel, F1);
    const expected = units === 'imperial' ? displayLb(500) : '500';
    expect(bits.input.value).toBe(expected);
    expect(bits.span.dataset.unit).toBe('kg');
    expect(bits.span.textContent).toBe(units === 'imperial' ? 'lb' : 'kg');
    expect(bits.hint.textContent).toContain(units === 'imperial' ? 'lb' : 'kg');
    fill(panel, '[data-testid="pool-date"]', '2026-11-06', 'change');
    fill(panel, '[data-testid="pool-time"]', '09:00');
    button(panel, 'Save').click();
    expect(panel.querySelector('.auth-error')?.textContent || '').toBe('');
    const item = getAll('eventFeedCheckItems').find(row => row.locationId === F1 && row.remainingQuantity > 0);
    expect(item.remainingQuantity).toBe(500);
    expect(item.unitSnapshot).toBe('kg');
  });

  it('converts a typed lb remaining on Feed pool check back to kg', () => {
    const event = world('imperial', { mass: true, second: false });
    openFeedCheckSheet(event, OP);
    const panel = document.querySelector('#feed-check-sheet-panel');
    fill(panel, '[data-testid="pool-date"]', '2026-11-06', 'change');
    fill(panel, '[data-testid="pool-time"]', '09:00');
    fill(panel, '[data-testid="pool-remaining-' + HAY + '-' + F1 + '"]', String(lbOf(100)));
    button(panel, 'Save').click();
    expect(panel.querySelector('.auth-error')?.textContent || '').toBe('');
    const item = getAll('eventFeedCheckItems').find(row => row.locationId === F1);
    expect(item.remainingQuantity).toBeCloseTo(100, 8);
    expect(item.unitSnapshot).toBe('kg');
  });

  it.each(['imperial', 'metric'])('edits a stocked mass reading in the farm weight unit and keeps exact kg (%s)', (units) => {
    const event = world(units, { mass: true, second: false });
    writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', readings: [{ locationId: F1, feedTypeId: HAY, remainingQuantity: 400, unit: 'kg' }] });
    const header = getAll('eventFeedChecks').find(row => row.date === '2026-11-06');
    const row = getAll('eventFeedCheckItems').find(item => item.feedCheckId === header.id);
    openEditFeedCheckDialog(header, row, event, OP);
    const panel = document.querySelector('#edit-fc-panel');
    const bits = cardBits(panel, F1);
    expect(bits.input.value).toBe(units === 'imperial' ? displayLb(400) : '400');
    expect(bits.span.dataset.unit).toBe('kg');
    expect(bits.span.textContent).toBe(units === 'imperial' ? 'lb' : 'kg');
    fill(panel, '[data-testid="pool-time"]', '09:00');
    const confirm = [...panel.querySelectorAll('button')].find(node => node.textContent.includes('Confirm time'));
    confirm?.click();
    button(panel, 'Save').click();
    expect(panel.querySelector('.auth-error')?.textContent || '').toBe('');
    expect(getById('eventFeedCheckItems', row.id).remainingQuantity).toBe(400);
  });

  it.each(['imperial', 'metric'])('prefills Move feed pool remaining in the farm weight unit (%s)', (units) => {
    const event = world(units, { mass: true, second: false });
    openMoveFeedOutSheet(event, OP, FARM, { preselectFeedTypeId: HAY, preselectLocationId: F1 });
    const panel = document.querySelector('#move-feed-out-panel');
    const remaining = panel.querySelector('[data-testid="pool-remaining-' + HAY + '-' + F1 + '"]');
    expect(remaining.value).toBe(units === 'imperial' ? displayLb(500) : '500');
    expect(panel.textContent).toContain(units === 'imperial' ? 'Amount to move (lb)' : 'Amount to move (kg)');
    expect(panel.textContent).toContain(units === 'imperial' ? 'lb' : 'kg');
  });

  it('converts typed lb move amounts and writes the confirm text from canonical kg', () => {
    const event = world('imperial', { mass: true, second: false });
    openMoveFeedOutSheet(event, OP, FARM, { preselectFeedTypeId: HAY, preselectLocationId: F1 });
    const panel = document.querySelector('#move-feed-out-panel');
    fill(panel, '[data-testid="pool-date"]', '2026-11-06', 'change');
    fill(panel, '[data-testid="pool-time"]', '09:00');
    fill(panel, '[data-testid="pool-remaining-' + HAY + '-' + F1 + '"]', displayLb(500));
    fill(panel, '[data-testid="pool-move-' + HAY + '-' + F1 + '"]', String(lbOf(100)));
    fill(panel, '[data-testid="pool-destination"]', 'storage|shed', 'change');
    button(panel, 'Save').click();
    expect(panel.querySelector('.auth-error')?.textContent || '').toBe('');
    const confirmText = window.confirm.mock.calls.map(call => String(call[0])).join('\n');
    expect(confirmText).toContain('220 lb');
    expect(confirmText).not.toContain('486 lb');
    const removal = getAll('eventFeedEntries').find(row => row.kind === 'pool_removal');
    expect(removal.quantity).toBeCloseTo(100, 8);
    expect(removal.unitSnapshot).toBe('kg');
    const check = getAll('eventFeedCheckItems').find(row => row.locationId === F1);
    expect(check.remainingQuantity).toBe(500);
  });

  it('saves a typed lb remaining on close and sub-move as kg', () => {
    const event = world('imperial', { mass: true, second: false });
    openCloseEventSheet(event, OP);
    const closePanel = document.querySelector('#close-event-sheet-panel');
    const closeInput = closePanel.querySelector('[data-testid="close-event-feed-' + HAY + '-' + F1 + '"]');
    expect(closeInput.value).toBe('0');
    expect(closePanel.textContent).toContain('lb');
    fill(closePanel, '[data-testid="close-event-date-out"]', '2026-11-08', 'change');
    fill(closePanel, '[data-testid="close-event-time-out"]', '09:00');
    fill(closePanel, '[data-testid="close-event-feed-' + HAY + '-' + F1 + '"]', String(lbOf(100)));
    closePanel.querySelector('[data-testid="close-event-save"]').click();
    const closeStatus = closePanel.querySelector('[data-testid="close-event-status"]')?.textContent || '';
    const closeItem = getAll('eventFeedCheckItems').find(row => row.locationId === F1 && getById('eventFeedChecks', row.feedCheckId)?.isCloseReading);
    expect({ closeStatus, qty: closeItem?.remainingQuantity, unit: closeItem?.unitSnapshot }).toEqual({ closeStatus: '', qty: expect.closeTo(100, 8), unit: 'kg' });
  });

  it('saves a typed lb remaining on sub-move close as kg', () => {
    world('imperial', { mass: true, second: false });
    openSubmoveCloseSheet(getById('eventPaddockWindows', 'pw1'), OP);
    const sub = document.querySelector('#submove-close-sheet-panel');
    const input = sub.querySelector('[data-testid="submove-close-feed-' + HAY + '-' + F1 + '"]');
    expect(input.value).toBe('0');
    expect(sub.textContent).toContain('lb');
    fill(sub, '[data-testid="submove-close-date"]', '2026-11-08', 'change');
    fill(sub, '[data-testid="submove-close-time"]', '09:00');
    fill(sub, '[data-testid="submove-close-feed-' + HAY + '-' + F1 + '"]', String(lbOf(100)));
    sub.querySelector('[data-testid="submove-close-save"]').click();
    const item = getAll('eventFeedCheckItems').find(row => row.locationId === F1);
    expect(item.remainingQuantity).toBeCloseTo(100, 8);
    expect(item.unitSnapshot).toBe('kg');
  });

  it('saves a typed lb remaining on Move wizard Step 3 as kg', () => {
    const massEvent = world('imperial', { mass: true, second: false });
    update('locations', F1, { type: 'confinement' }, Location.validate, Location.toSupabaseShape, 'locations');
    seed('locations', Location, { id: 'p3', farmId: FARM, name: 'P3', type: 'confinement' });
    seed('groups', Group, { id: 'g', farmId: FARM, name: 'Herd' });
    seed('animals', Animal, { id: 'cow', tagNum: '1', sex: 'F', dateBorn: '2024-01-01', active: true });
    seed('animalGroupMemberships', Membership, { animalId: 'cow', groupId: 'g', dateJoined: '2026-11-01' });
    seed('eventGroupWindows', GW, { id: 'gw', eventId: massEvent.id, groupId: 'g', dateJoined: '2026-11-01', headCount: 1, avgWeightKg: 500 });
    openMoveWizard(massEvent, OP, FARM);
    document.querySelector('[data-testid="move-wizard-dest-new"]').click();
    document.querySelector('[data-testid="move-wizard-step-1-next"]').click();
    document.querySelector('[data-testid="location-picker-item-p3"]').click();
    document.querySelector('[data-testid="move-wizard-step-2-next"]').click();
    const panel = document.querySelector('#move-wizard-sheet-panel');
    const input = panel.querySelector('[data-testid="move-wizard-residual-input-' + HAY + '-' + F1 + '"]');
    expect(input.value).toBe('');
    expect(panel.textContent).toContain('(lb)');
    input.value = String(lbOf(100));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(panel.querySelector('[data-testid="move-wizard-remaining-hint-' + HAY + '-' + F1 + '"]').textContent).toContain('lb');
    document.querySelector('[data-testid="move-wizard-save"]').click();
    const item = getAll('eventFeedCheckItems').find(row => row.locationId === F1 && getById('eventFeedChecks', row.feedCheckId)?.isCloseReading);
    expect(item.remainingQuantity).toBeCloseTo(100, 6);
    expect(item.unitSnapshot).toBe('kg');
  });

  it('keeps an emptied mass pool at 0 lb and stores a zero reading as kg', () => {
    const event = world('imperial', { mass: true, second: false });
    const id = writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', readings: [{ locationId: F1, feedTypeId: HAY, remainingQuantity: 0, unit: 'kg' }] });
    openFeedCheckSheet(event, OP);
    const panel = document.querySelector('#feed-check-sheet-panel');
    expect(panel.textContent).toContain('No feed pools have hay left at this time.');
    expect(button(panel, 'Save').disabled).toBe(true);
    expect(panel.querySelector(`[data-testid="pool-remaining-${HAY}-${F1}"]`)).toBeNull();
    const zero = getAll('eventFeedCheckItems').filter(row => row.remainingQuantity === 0 && row.locationId === F1);
    expect(zero).toHaveLength(1);
    expect(zero[0]).toMatchObject({ unitSnapshot: 'kg', weightPerUnitKgSnapshot: null, dmPctSnapshot: null });
    const header = getById('eventFeedChecks', id);
    const row = getAll('eventFeedCheckItems').find(itemRow => itemRow.feedCheckId === id);
    openEditFeedCheckDialog(header, row, event, OP);
    const bits = cardBits(document.querySelector('#edit-fc-panel'), F1);
    expect(bits.input.value).toBe('0');
    expect(bits.hint.textContent).toBe('0 lb');
    expect(bits.span.textContent).toBe('lb');
    expect(bits.span.dataset.unit).toBe('kg');
  });
});

describe('count pool labels', () => {
  beforeEach(() => { document.body.replaceChildren(); });

  function hintOf(root, loc) {
    return cardBits(root, loc).hint.textContent;
  }

  it('keeps the labelled-batch, mass, and estimate copy', () => {
    const copy = JSON.parse(readFileSync('src/i18n/locales/en.json', 'utf8'));
    expect(copy.pool.return).toBe('Return as labelled blended batch');
    expect(copy.pool.mass).toBe('Mixed/unverified units — as-fed mass only until empty');
    expect(copy.pool.estimate).toBe('Blended count estimate');
  });

  it('shows one delivery and several same-weight deliveries as a count only', () => {
    const event = world('metric', { second: false });
    openFeedCheckSheet(event, OP);
    expect(hintOf(document.querySelector('#feed-check-sheet-panel'), F1)).toBe('1 Round bale');
    document.body.replaceChildren();
    const move = document.createElement('div');
    document.body.appendChild(move);
    renderPoolTransferForm(move, event, OP, {});
    expect(hintOf(move, F1)).toBe('1 Round bale');
    expect(hintOf(move, F1)).not.toContain('·');

    const snap = inventoryPoolSnapshot(getById('batches', 'b'));
    seed('eventFeedEntries', Entry, { id: 'fed-same', eventId: 'e', locationId: F1, batchId: 'b', date: '2026-11-05', time: '10:00', quantity: 2, ...snap });
    document.body.replaceChildren();
    openFeedCheckSheet(event, OP);
    expect(hintOf(document.querySelector('#feed-check-sheet-panel'), F1)).toBe('3 Round bales');
    document.body.replaceChildren();
    const moveMore = document.createElement('div');
    document.body.appendChild(moveMore);
    renderPoolTransferForm(moveMore, event, OP, {});
    expect(hintOf(moveMore, F1)).toBe('3 Round bales');
    expect(hintOf(moveMore, F1)).not.toContain('Blended');
  });

  it('keeps the mass tag on a weight-based pool on the check and on Move feed', () => {
    const event = world('imperial', { mass: true, second: false });
    openFeedCheckSheet(event, OP);
    const checked = hintOf(document.querySelector('#feed-check-sheet-panel'), F1);
    expect(checked).toContain(' · ');
    expect(checked).toContain('Mixed/unverified units — as-fed mass only until empty');
    expect(checked).not.toContain('Blended feed');
    document.body.replaceChildren();
    const move = document.createElement('div');
    document.body.appendChild(move);
    renderPoolTransferForm(move, event, OP, {});
    const moved = hintOf(move, F1);
    expect(moved).toContain(' · ');
    expect(moved).toContain('Mixed/unverified units — as-fed mass only until empty');
  });

  it('keeps the estimate tag when deliveries have different weights', () => {
    const event = world('metric', { second: false });
    const snap = inventoryPoolSnapshot(getById('batches', 'b'));
    seed('eventFeedEntries', Entry, {
      id: 'fed-mix', eventId: 'e', locationId: F1, batchId: 'b', date: '2026-11-05', time: '10:00', quantity: 1,
      ...snap, weightPerUnitKgSnapshot: 300,
    });
    openFeedCheckSheet(event, OP);
    expect(hintOf(document.querySelector('#feed-check-sheet-panel'), F1)).toBe('2 Round bales · Blended count estimate');
    document.body.replaceChildren();
    const move = document.createElement('div');
    document.body.appendChild(move);
    renderPoolTransferForm(move, event, OP, {});
    expect(hintOf(move, F1)).toBe('2 Round bales · Blended count estimate');
    expect(hintOf(move, F1)).not.toContain('Blended feed');
  });

  it('shows an emptied count pool with no tag, and leaves it off Move feed', () => {
    const event = world('imperial');
    writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', readings: [{ locationId: F5, feedTypeId: HAY, remainingQuantity: 0, unit: 'bale' }] });
    openFeedCheckSheet(event, OP);
    const check = document.querySelector('#feed-check-sheet-panel');
    expect(check.querySelector(`[data-testid="pool-remaining-${HAY}-${F5}"]`)).toBeNull();
    expect(hintOf(check, F1)).toBe('1 Round bale');
    document.body.replaceChildren();
    const move = document.createElement('div');
    document.body.appendChild(move);
    renderPoolTransferForm(move, event, OP, {});
    expect(move.querySelector(`[data-testid="pool-remaining-${HAY}-${F5}"]`)).toBeNull();
    expect(hintOf(move, F1)).toBe('1 Round bale');
  });
});
