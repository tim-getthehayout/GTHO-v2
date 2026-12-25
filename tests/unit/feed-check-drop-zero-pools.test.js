/** New Feed pool check omits pools already at 0.
 * Brief session_briefs/FEED_CHECK_DROP_ZERO_POOLS_2026-12-25.md. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import '../../src/calcs/core.js';
import { writePoolCheck, inventoryPoolSnapshot } from '../../src/features/feed/pool-ledger.js';
import { openFeedCheckSheet } from '../../src/features/feed/check.js';
import { openEditFeedCheckDialog } from '../../src/features/events/edit-feed-check.js';
import { openCloseEventSheet } from '../../src/features/events/close.js';
import { getAll, getById } from '../../src/data/store.js';
import { resetForms, seed, fill, button, OP, FARM } from './manual-entry-helpers.js';
import * as Type from '../../src/entities/feed-type.js';
import * as Batch from '../../src/entities/batch.js';
import * as EventEntity from '../../src/entities/event.js';
import * as Location from '../../src/entities/location.js';
import * as PW from '../../src/entities/event-paddock-window.js';
import * as Entry from '../../src/entities/event-feed-entry.js';

const HAY = 'hay';
const F1 = 'f1';
const F5 = 'f5';
const NONE = 'No feed pools have hay left at this time.';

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
  if (second) seed('eventFeedEntries', Entry, { id: 'fed-5', eventId: 'e', locationId: F5, batchId: 'b', date: '2026-11-05', time: '08:00', quantity: 2, ...snap, ...(mass ? { unitSnapshot: 'flake' } : {}) });
  return event;
}

function deliver(id, loc, date, time, quantity) {
  const snap = inventoryPoolSnapshot(getById('batches', 'b'));
  return seed('eventFeedEntries', Entry, { id, eventId: 'e', locationId: loc, batchId: 'b', date, time, quantity, ...snap });
}

function read(loc, quantity, extra = {}) {
  return { locationId: loc, feedTypeId: HAY, remainingQuantity: quantity, unit: 'bale', ...extra };
}

function openCheck(event) {
  openFeedCheckSheet(event, OP);
  return document.querySelector('#feed-check-sheet-panel');
}

function setClock(panel, date, time) {
  fill(panel, '[data-testid="pool-date"]', date, 'change');
  if (time != null) fill(panel, '[data-testid="pool-time"]', time);
}

function cardFor(root, loc) {
  const input = root.querySelector(`[data-testid="pool-remaining-${HAY}-${loc}"]`);
  if (!input) return null;
  const card = input.closest('[data-testid="pool-card"]');
  return {
    input,
    card,
    span: card.querySelector('span[data-unit]'),
    hint: card.querySelector('p.form-hint'),
    select: card.querySelector(`[data-testid="pool-select-${HAY}-${loc}"]`),
    residual: card.querySelector(`[data-testid="pool-residual-${HAY}-${loc}"]`),
  };
}

function shown(root, loc) {
  const bits = cardFor(root, loc);
  return bits && !bits.card.hidden ? bits : null;
}

function emptyLine(panel) {
  return panel.querySelector('[data-testid="pool-none-left"]');
}

function setChecked(box, value) {
  box.checked = value;
  box.dispatchEvent(new Event('change', { bubbles: true }));
}

function saveCheck(panel) {
  button(panel, 'Save').click();
  const anyway = panel.querySelector('[data-testid="pool-plausibility-save-anyway"]');
  if (anyway) anyway.click();
  expect(panel.querySelector('.auth-error').textContent).toBe('');
}

function visibleNames(panel) {
  return [...panel.querySelectorAll('[data-testid="pool-card"]')]
    .filter(node => !node.hidden)
    .map(node => node.querySelector('label').textContent);
}

function expectCardsBeforeNotes(panel) {
  const notes = panel.querySelector('[data-testid="pool-notes"]');
  for (const card of panel.querySelectorAll('[data-testid="pool-card"]')) {
    expect(card.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
}

describe('new feed pool check drops pools already at 0', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 25, 15, 0, 0));
    document.body.replaceChildren();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('hides a pool emptied by an earlier check and keeps the stocked pool', () => {
    const event = world('metric');
    writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', readings: [read(F5, 0)] });
    const panel = openCheck(event);
    expect(panel.querySelector('h3').textContent).toBe('Feed pool check');
    expect(cardFor(panel, F5)).toBeNull();
    const stocked = shown(panel, F1);
    expect(stocked.input.value).toBe('1');
    expect(stocked.select.checked).toBe(true);
    expect(stocked.residual.checked).toBe(false);
    expect(emptyLine(panel)).toBeNull();
    expect(button(panel, 'Save').disabled).toBe(false);
  });

  it('hides a pool emptied by a residual-marked check', () => {
    const event = world('metric');
    writePoolCheck({
      operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00',
      readings: [read(F5, 1, { residual: true })],
    });
    const panel = openCheck(event);
    expect(cardFor(panel, F5)).toBeNull();
    expect(shown(panel, F1).input.value).toBe('1');
    expect(shown(panel, F1).residual.checked).toBe(false);
    expect(emptyLine(panel)).toBeNull();
  });

  it('hides a pool before a later delivery and shows it afterwards, prefilled', () => {
    const event = world('metric', { second: false });
    deliver('fed-later', F5, '2026-12-26', '08:00', 3);
    const panel = openCheck(event);
    expect(cardFor(panel, F5)).toBeNull();
    fill(panel, `[data-testid="pool-remaining-${HAY}-${F1}"]`, '0.5');
    setClock(panel, '2026-12-26', '12:00');
    const arrived = shown(panel, F5);
    expect(arrived.input.value).toBe('3');
    expect(arrived.select.checked).toBe(true);
    expect(arrived.residual.checked).toBe(false);
    expect(shown(panel, F1).input.value).toBe('0.5');
    expect(visibleNames(panel)).toEqual(['Round bale- Grass → F - 1', 'Round bale- Grass → F - 5']);
    expectCardsBeforeNotes(panel);
    expect(emptyLine(panel)).toBeNull();
    setClock(panel, '2026-12-25', '15:00');
    expect(cardFor(panel, F5).card.hidden).toBe(true);
    expect(cardFor(panel, F5).input.value).toBe('3');
    expect(shown(panel, F1).input.value).toBe('0.5');
    expect(visibleNames(panel)).toEqual(['Round bale- Grass → F - 1']);
    expect(emptyLine(panel)).toBeNull();
    expectCardsBeforeNotes(panel);
  });

  it('hides a stocked pool once the clock passes the check that emptied it', () => {
    const event = world('metric');
    writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', readings: [read(F1, 0)] });
    const panel = openCheck(event);
    expect(cardFor(panel, F1)).toBeNull();
    expect(shown(panel, F5)).toBeTruthy();
    setClock(panel, '2026-11-05', '12:00');
    expect(shown(panel, F1).input.value).toBe('1');
    expect(shown(panel, F5).input.value).toBe('2');
    setClock(panel, '2026-11-06', '12:00');
    expect(cardFor(panel, F1).card.hidden).toBe(true);
    expect(shown(panel, F5).input.value).toBe('2');
    expect(emptyLine(panel)).toBeNull();
    expectCardsBeforeNotes(panel);
  });

  it('shows a pool that was empty when the sheet opened once a later delivery stocks it', () => {
    vi.setSystemTime(new Date(2026, 10, 10, 15, 0, 0));
    const event = world('metric');
    writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', readings: [read(F1, 0)] });
    deliver('fed-back', F1, '2026-11-20', '08:00', 4);
    const panel = openCheck(event);
    expect(cardFor(panel, F1)).toBeNull();
    expect(shown(panel, F5).input.value).toBe('2');
    expect(emptyLine(panel)).toBeNull();
    setClock(panel, '2026-11-20', '12:00');
    const back = shown(panel, F1);
    expect(back.input.value).toBe('4');
    expect(back.select.checked).toBe(true);
    expect(back.residual.checked).toBe(false);
    expect(visibleNames(panel)).toEqual(['Round bale- Grass → F - 1', 'Round bale- Grass → F - 5']);
    expectCardsBeforeNotes(panel);
    expect(button(panel, 'Save').disabled).toBe(false);
  });

  it('keeps drafts on a card that stays, restores a hidden card, and does not save it', () => {
    const event = world('metric');
    writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', readings: [read(F1, 0)] });
    const panel = openCheck(event);
    setClock(panel, '2026-11-05', '12:00');
    const f1 = shown(panel, F1);
    expect(f1.input.value).toBe('1');
    fill(panel, `[data-testid="pool-remaining-${HAY}-${F1}"]`, '0.4');
    setChecked(f1.select, false);
    setChecked(f1.residual, true);
    fill(panel, `[data-testid="pool-remaining-${HAY}-${F5}"]`, '0.7');
    setClock(panel, '2026-11-06', '12:00');
    expect(cardFor(panel, F1).card.hidden).toBe(true);
    expect(cardFor(panel, F1).input.value).toBe('0.4');
    const stayed = shown(panel, F5);
    expect(stayed.input.value).toBe('0.7');
    expect(stayed.select.checked).toBe(true);
    expect(stayed.residual.checked).toBe(false);
    setClock(panel, '2026-11-05', '12:00');
    const restored = shown(panel, F1);
    expect(restored.input.value).toBe('0.4');
    expect(restored.select.checked).toBe(false);
    expect(restored.residual.checked).toBe(true);
    expect(shown(panel, F5).input.value).toBe('0.7');
    setChecked(restored.select, true);
    setClock(panel, '2026-11-06', '12:00');
    expect(cardFor(panel, F1).card.hidden).toBe(true);
    expect(cardFor(panel, F1).select.checked).toBe(true);
    saveCheck(panel);
    const created = getAll('eventFeedChecks').find(row => row.date === '2026-11-06' && row.time === '12:00');
    const items = getAll('eventFeedCheckItems').filter(row => row.feedCheckId === created.id);
    expect(items.map(row => row.locationId)).toEqual([F5]);
    expect(items[0].remainingQuantity).toBe(0.7);
    expect(getAll('eventFeedEntries').some(row => row.transferId === created.id)).toBe(false);
  });

  it('shows the empty line and disables Save when every pool is at 0, then brings a pool back', () => {
    const event = world('metric');
    writePoolCheck({
      operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00',
      readings: [read(F1, 0), read(F5, 0)],
    });
    const panel = openCheck(event);
    expect(cardFor(panel, F1)).toBeNull();
    expect(cardFor(panel, F5)).toBeNull();
    expect(emptyLine(panel).textContent).toBe(NONE);
    expect(emptyLine(panel).tagName).toBe('P');
    expect(button(panel, 'Save').disabled).toBe(true);
    const before = getAll('eventFeedChecks').length;
    button(panel, 'Save').click();
    expect(getAll('eventFeedChecks')).toHaveLength(before);
    setClock(panel, '2026-11-05', '12:00');
    expect(emptyLine(panel)).toBeNull();
    expect(panel.textContent).not.toContain(NONE);
    expect(button(panel, 'Save').disabled).toBe(false);
    expect(shown(panel, F1).input.value).toBe('1');
    expect(shown(panel, F5).input.value).toBe('2');
    expect(visibleNames(panel)).toEqual(['Round bale- Grass → F - 1', 'Round bale- Grass → F - 5']);
    expectCardsBeforeNotes(panel);
    setClock(panel, '2026-11-06', '12:00');
    expect(cardFor(panel, F1).card.hidden).toBe(true);
    expect(cardFor(panel, F5).card.hidden).toBe(true);
    expect(emptyLine(panel).textContent).toBe(NONE);
    expect(button(panel, 'Save').disabled).toBe(true);
    expect(cardFor(panel, F1).input.value).toBe('1');
    expect(cardFor(panel, F5).input.value).toBe('2');
  });

  it('shows the empty line when the event has no feed', () => {
    resetForms('metric');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    seed('feedTypes', Type, { id: HAY, name: 'Round bale- Grass', category: 'hay', unit: 'bale' });
    seed('locations', Location, { id: F1, farmId: FARM, name: 'F - 1', type: 'land', landUse: 'pasture' });
    const event = seed('events', EventEntity, { id: 'e', farmId: FARM });
    seed('eventPaddockWindows', PW, { id: 'pw1', eventId: 'e', locationId: F1, dateOpened: '2026-11-01' });
    const panel = openCheck(event);
    expect(panel.querySelector('[data-testid="pool-card"]')).toBeNull();
    expect(emptyLine(panel).textContent).toBe(NONE);
    expect(button(panel, 'Save').disabled).toBe(true);
    button(panel, 'Save').click();
    expect(getAll('eventFeedChecks')).toHaveLength(0);
  });

  it('keeps a typed 0 on a stocked pool and saves that 0', () => {
    const event = world('metric');
    writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', readings: [read(F5, 0)] });
    const panel = openCheck(event);
    expect(cardFor(panel, F5)).toBeNull();
    fill(panel, `[data-testid="pool-remaining-${HAY}-${F1}"]`, '0');
    expect(shown(panel, F1).input.value).toBe('0');
    expect(shown(panel, F1).card.hidden).toBe(false);
    expect(emptyLine(panel)).toBeNull();
    expect(button(panel, 'Save').disabled).toBe(false);
    saveCheck(panel);
    const created = getAll('eventFeedChecks').find(row => row.date === '2026-12-25');
    const items = getAll('eventFeedCheckItems').filter(row => row.feedCheckId === created.id);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ locationId: F1, remainingQuantity: 0 });
  });

  it('edits and deletes a saved 0 observation', () => {
    const event = world('metric', { second: false });
    const id = writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', readings: [read(F1, 0)] });
    const header = getById('eventFeedChecks', id);
    const row = getAll('eventFeedCheckItems').find(item => item.feedCheckId === id);
    openEditFeedCheckDialog(header, row, event, OP);
    const panel = document.querySelector('#edit-fc-panel');
    expect(panel.querySelector('h3').textContent).toBe('Edit feed pool observation');
    expect(emptyLine(panel)).toBeNull();
    expect(shown(panel, F1).input.value).toBe('0');
    expect(shown(panel, F1).card.hidden).toBe(false);
    expect(button(panel, 'Save').disabled).toBe(false);
    expect(button(panel, 'Delete')).toBeTruthy();
    setClock(panel, '2026-11-07', '09:00');
    expect(shown(panel, F1).input.value).toBe('0');
    expect(shown(panel, F1).card.hidden).toBe(false);
    expect(emptyLine(panel)).toBeNull();
    expect(panel.textContent).not.toContain(NONE);
    fill(panel, '[data-testid="pool-notes"]', 'kept');
    saveCheck(panel);
    const saved = getById('eventFeedChecks', id);
    expect(saved.notes).toBe('kept');
    expect(saved.date).toBe('2026-11-07');
    const savedRow = getAll('eventFeedCheckItems').find(item => item.feedCheckId === id);
    expect(savedRow.remainingQuantity).toBe(0);
    openEditFeedCheckDialog(saved, savedRow, event, OP);
    const again = document.querySelector('#edit-fc-panel');
    expect(shown(again, F1).input.value).toBe('0');
    button(again, 'Delete').click();
    expect(again.querySelector('.auth-error').textContent).toBe('');
    expect(getById('eventFeedChecks', id)).toBeFalsy();
    expect(getAll('eventFeedCheckItems').some(item => item.feedCheckId === id)).toBe(false);
  });

  it('edits a residual-marked observation with the residual quantity and the box checked', () => {
    const event = world('metric', { second: false });
    const id = writePoolCheck({
      operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00',
      readings: [read(F1, 1, { residual: true })],
    });
    const header = getById('eventFeedChecks', id);
    const row = getAll('eventFeedCheckItems').find(item => item.feedCheckId === id);
    openEditFeedCheckDialog(header, row, event, OP);
    const panel = document.querySelector('#edit-fc-panel');
    expect(panel.querySelector('h3').textContent).toBe('Edit feed pool observation');
    const bits = shown(panel, F1);
    expect(bits.input.value).toBe('1');
    expect(bits.residual.checked).toBe(true);
    expect(bits.card.hidden).toBe(false);
    expect(emptyLine(panel)).toBeNull();
    expect(panel.textContent).not.toContain(NONE);
    expect(button(panel, 'Save').disabled).toBe(false);
  });

  it.each(['imperial', 'metric'])('hides an emptied mass pool on a new check (%s)', (units) => {
    const event = world(units, { mass: true, second: false });
    writePoolCheck({
      operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00',
      readings: [{ locationId: F1, feedTypeId: HAY, remainingQuantity: 0, unit: 'kg' }],
    });
    const panel = openCheck(event);
    expect(cardFor(panel, F1)).toBeNull();
    expect(emptyLine(panel).textContent).toBe(NONE);
    expect(button(panel, 'Save').disabled).toBe(true);
    expect(panel.textContent).not.toContain('Round bale');
  });

  it('still lists a zero pool when closing the event', () => {
    const event = world('imperial');
    writePoolCheck({ operationId: OP, eventId: 'e', date: '2026-11-06', time: '09:00', readings: [read(F5, 0)] });
    openCloseEventSheet(event, OP);
    const closePanel = document.querySelector('#close-event-sheet-panel');
    expect(closePanel.textContent).toContain('Delivered: 0 Round bales');
    expect(closePanel.textContent).toContain('Delivered: 1 Round bale');
  });
});
