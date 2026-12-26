/** Historical feed check and delivery time prompt.
 * Brief session_briefs/HISTORICAL_TIME_PROMPT_FIX_2026-12-26.md. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../src/calcs/core.js';
import { getAll, getById } from '../../src/data/store.js';
import * as Batch from '../../src/entities/batch.js';
import * as Entry from '../../src/entities/event-feed-entry.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PW from '../../src/entities/event-paddock-window.js';
import * as Type from '../../src/entities/feed-type.js';
import * as Location from '../../src/entities/location.js';
import { placeInitialBalance } from '../../src/features/feed/batch-balances.js';
import { inventoryPoolSnapshot, writePoolCheck } from '../../src/features/feed/pool-ledger.js';
import { renderPoolCheckForm, renderPoolTransferForm } from '../../src/features/feed/pool-forms.js';
import {
  closeForm, getFormState, isFormOpen, openAddMode, openEditMode, renderInlineFeedForm,
} from '../../src/features/events/feed-entry-inline-form.js';
import { explicitObservationTime, validateObservationTime } from '../../src/ui/explicit-observation-time.js';
import { button, FARM, fill, OP, resetForms, seed } from './manual-entry-helpers.js';

const TODAY = '2026-12-26';
const PAST = '2026-12-23';
const OTHER = '2026-12-22';
const HAY = 'hay';
const F1 = 'f1';
const ENTER = 'Enter a time (including AM/PM) for this historical observation.';
const EXPLICIT = 'Enter or confirm the time for this historical observation.';

function confirmOf(root) {
  return [...root.querySelectorAll('button')].find((node) => node.textContent.startsWith('Confirm time'));
}
function hintOf(root) {
  return root.querySelector('[data-testid="explicit-time"]');
}
function status(root) {
  return root.querySelector('.auth-error')?.textContent || '';
}
function expectAsking(root) {
  expect(root.querySelector('input[type="time"]').value).toBe('');
  expect(hintOf(root).textContent).toBe(ENTER);
  expect(hintOf(root).textContent).not.toMatch(/confirm/i);
  expect(confirmOf(root).hidden).toBe(true);
}
function expectReadback(root, timeValue) {
  expect(root.querySelector('input[type="time"]').value).toBe(timeValue);
  expect(hintOf(root).textContent).toBe(`Time: ${timeValue}`);
  expect(confirmOf(root).hidden).toBe(true);
}
function expectNeedsConfirm(root, timeValue) {
  expect(root.querySelector('input[type="time"]').value).toBe(timeValue);
  expect(hintOf(root).textContent).toBe(EXPLICIT);
  expect(confirmOf(root).hidden).toBe(false);
  expect(confirmOf(root).textContent).toBe(`Confirm time ${timeValue}`);
}
function savePool(root) {
  button(root, 'Save').click();
  root.querySelector('[data-testid="pool-plausibility-save-anyway"]')?.click();
}
function mountWidget({ date, time, explicitTimeDate }) {
  const state = { date, time, explicitTimeDate };
  const dateInput = document.createElement('input');
  dateInput.type = 'date';
  dateInput.value = date;
  const timeInput = document.createElement('input');
  timeInput.type = 'time';
  timeInput.value = time;
  const root = document.createElement('div');
  root.append(dateInput, timeInput, explicitObservationTime(state, dateInput, timeInput));
  document.body.append(root);
  return { state, dateInput, timeInput, root };
}
function runNewFlow(root, { save, saved, readState, closedOver, date = PAST }) {
  fill(root, 'input[type="date"]', date, 'change');
  expectAsking(root);
  if (readState) {
    expect(readState().explicitTimeDate).toBeNull();
    expect(readState().time).toBe('');
  }
  save();
  expect(status(root)).toBe(ENTER);
  expect(saved()).toBe(false);

  fill(root, 'input[type="time"]', '14:00');
  expectReadback(root, '14:00');
  if (readState) expect(readState().explicitTimeDate).toBe(date);

  fill(root, 'input[type="time"]', '');
  expectAsking(root);
  expect(hintOf(root).textContent).not.toContain('00:00');
  if (readState) {
    expect(readState().explicitTimeDate).toBeNull();
    expect(readState().time).toBe('');
  }
  save();
  expect(status(root)).toBe(ENTER);
  expect(saved()).toBe(false);

  if (closedOver) {
    const time = root.querySelector('input[type="time"]');
    time.value = '14:00';
    save();
    expect(status(root)).toBe(EXPLICIT);
    expect(saved()).toBe(false);
    time.value = '';
    time.dispatchEvent(new Event('input', { bubbles: true }));
    expectAsking(root);
  }

  fill(root, 'input[type="time"]', '14:00');
  expectReadback(root, '14:00');
  save();
  expect(status(root)).toBe('');
  expect(saved()).toBe(true);
}
function runBlur(root, { readState, date = PAST } = {}) {
  fill(root, 'input[type="date"]', date, 'change');
  expectAsking(root);
  const time = root.querySelector('input[type="time"]');
  time.value = '';
  time.dispatchEvent(new Event('blur', { bubbles: true }));
  expectAsking(root);
  if (readState) {
    expect(readState().explicitTimeDate).toBeNull();
    expect(readState().time).toBe('');
  }
  time.value = '16:45';
  time.dispatchEvent(new Event('blur', { bubbles: true }));
  expectReadback(root, '16:45');
  if (readState) expect(readState().explicitTimeDate).toBe(date);
}
function runEditConfirm(root, timeValue, { save, saved, readState }) {
  expectNeedsConfirm(root, timeValue);
  if (readState) expect(readState().explicitTimeDate).toBeNull();
  save();
  expect(status(root)).toBe(EXPLICIT);
  expect(saved()).toBe(false);
  confirmOf(root).click();
  expectReadback(root, timeValue);
  if (readState) expect(readState().explicitTimeDate).toBe(root.querySelector('input[type="date"]').value);
  save();
  expect(status(root)).toBe('');
  expect(saved()).toBe(true);
}
function runEditBlur(root, timeValue, { readState } = {}) {
  expectNeedsConfirm(root, timeValue);
  const time = root.querySelector('input[type="time"]');
  const hint = hintOf(root).textContent;
  const hidden = confirmOf(root).hidden;
  time.value = '';
  time.dispatchEvent(new Event('blur', { bubbles: true }));
  expect(hintOf(root).textContent).toBe(hint);
  expect(confirmOf(root).hidden).toBe(hidden);
  if (readState) {
    expect(readState().time).toBe(timeValue);
    expect(readState().explicitTimeDate).toBeNull();
  }
  time.value = timeValue;
  time.dispatchEvent(new Event('blur', { bubbles: true }));
  expectReadback(root, timeValue);
  if (readState) expect(readState().explicitTimeDate).toBe(root.querySelector('input[type="date"]').value);
}
function poolWorld() {
  seed('feedTypes', Type, { id: HAY, name: 'Round bale- Grass', category: 'hay', unit: 'bale' });
  seed('locations', Location, { id: F1, farmId: FARM, name: 'F - 1', type: 'land', landUse: 'pasture' });
  seed('locations', Location, { id: 'shed', farmId: FARM, name: 'Shed', type: 'storage' });
  const event = seed('events', EventEntity, { id: 'e', farmId: FARM });
  seed('eventPaddockWindows', PW, { id: 'pw1', eventId: 'e', locationId: F1, dateOpened: '2026-11-01' });
  const batch = seed('batches', Batch, {
    id: 'b', name: 'Hay', feedTypeId: HAY, unit: 'bale', weightPerUnitKg: 500, dmPct: 80, quantity: 10, remaining: 8,
  });
  const snap = inventoryPoolSnapshot(batch);
  seed('eventFeedEntries', Entry, {
    id: 'fed-1', eventId: 'e', locationId: F1, batchId: 'b', date: '2026-11-05', time: '08:00', quantity: 1, ...snap,
  });
  return event;
}
function mountPool(render) {
  const panel = document.createElement('div');
  document.body.append(panel);
  const close = vi.fn();
  render(panel, close);
  return { panel, saved: () => close.mock.calls.length > 0 };
}
function savedCheck(date, time) {
  const id = writePoolCheck({
    operationId: OP, eventId: 'e', date, time,
    readings: [{ locationId: F1, feedTypeId: HAY, remainingQuantity: 1, unit: 'bale' }],
  });
  return {
    check: getById('eventFeedChecks', id),
    item: getAll('eventFeedCheckItems').find((row) => row.feedCheckId === id),
  };
}
function inlineWorld() {
  seed('locations', Location, { id: 'barn', farmId: FARM, name: 'Barn', type: 'storage' });
  seed('locations', Location, { id: 'pasture', farmId: FARM, name: 'Pasture', type: 'land', landUse: 'pasture' });
  const event = seed('events', EventEntity, { id: 'event', farmId: FARM });
  seed('eventPaddockWindows', PW, { eventId: event.id, locationId: 'pasture', dateOpened: '2026-11-01' });
  seed('batches', Batch, {
    id: 'hay-a', name: 'hay-a', feedTypeId: HAY, quantity: 10, remaining: 10, unit: 'bale', weightPerUnitKg: 500, dmPct: 85,
  });
  placeInitialBalance({ operationId: OP, batchId: 'hay-a', locationId: 'barn', quantity: 10 });
  return event;
}
function mountInline(event, entry) {
  const mount = document.createElement('div');
  document.body.append(mount);
  if (entry) openEditMode(entry);
  else openAddMode(event);
  renderInlineFeedForm(mount, { event, operationId: OP });
  if (!entry) {
    mount.querySelector('.batch-sel').click();
    fill(mount, '[data-testid="feed-form-source-hay-a"]', 'barn', 'change');
    fill(mount, 'input[type="number"]', '2');
  }
  return mount;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 26, 12, 0, 0));
  closeForm();
  resetForms();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => {
  closeForm();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('explicit observation time', () => {
  it('asks for a time on a new historical date, accepts a typed time, and clears confirmation when the time is emptied', () => {
    const { state, root } = mountWidget({ date: TODAY, time: '12:00', explicitTimeDate: TODAY });
    expectReadback(root, '12:00');
    expect(() => validateObservationTime(state)).not.toThrow();

    fill(root, 'input[type="date"]', PAST, 'change');
    expect(state).toMatchObject({ date: PAST, time: '', explicitTimeDate: null });
    expectAsking(root);
    expect(() => validateObservationTime(state)).toThrow(ENTER);

    fill(root, 'input[type="time"]', '14:00', 'change');
    expect(state).toMatchObject({ time: '14:00', explicitTimeDate: PAST });
    expectReadback(root, '14:00');
    expect(() => validateObservationTime(state)).not.toThrow();

    fill(root, 'input[type="time"]', '');
    expect(state.explicitTimeDate).toBeNull();
    expect(state.time).toBe('');
    expectAsking(root);
    expect(hintOf(root).textContent).not.toContain('00:00');
    expect(() => validateObservationTime(state)).toThrow(ENTER);
  });

  it('shows Confirm time for a saved historical clock, then reads the time back after Confirm', () => {
    const { state, root } = mountWidget({ date: PAST, time: '15:30', explicitTimeDate: null });
    expectNeedsConfirm(root, '15:30');
    expect(() => validateObservationTime(state)).toThrow(EXPLICIT);
    confirmOf(root).click();
    expect(state.explicitTimeDate).toBe(PAST);
    expectReadback(root, '15:30');
    expect(() => validateObservationTime(state)).not.toThrow();
  });

  it('confirms a committed time on blur and ignores an empty or disconnected blur', () => {
    const { state, timeInput, root } = mountWidget({ date: PAST, time: '', explicitTimeDate: null });
    expectAsking(root);
    timeInput.value = '';
    timeInput.dispatchEvent(new Event('blur', { bubbles: true }));
    expect(state).toMatchObject({ time: '', explicitTimeDate: null });
    expectAsking(root);

    timeInput.value = '16:45';
    timeInput.dispatchEvent(new Event('blur', { bubbles: true }));
    expect(state).toMatchObject({ time: '16:45', explicitTimeDate: PAST });
    expectReadback(root, '16:45');

    timeInput.remove();
    timeInput.value = '09:00';
    timeInput.dispatchEvent(new Event('blur', { bubbles: true }));
    expect(state).toMatchObject({ time: '16:45', explicitTimeDate: PAST });
  });

  it('rejects a historical time that was not confirmed for that date', () => {
    expect(() => validateObservationTime({ date: PAST, time: '14:00', explicitTimeDate: null })).toThrow(EXPLICIT);
    expect(() => validateObservationTime({ date: TODAY, time: '', explicitTimeDate: null })).not.toThrow();
  });
});

describe('new feed pool check', () => {
  it('asks for a time after the date changes, then saves once a time is entered', () => {
    const event = poolWorld();
    const { panel, saved } = mountPool((node, close) => renderPoolCheckForm(node, event, OP, { close }));
    runNewFlow(panel, { save: () => savePool(panel), saved, closedOver: true });
    expect(getAll('eventFeedChecks').some((row) => row.date === PAST && row.time === '14:00')).toBe(true);
  });

  it('confirms a filled time on blur and ignores an empty blur', () => {
    const event = poolWorld();
    const { panel } = mountPool((node, close) => renderPoolCheckForm(node, event, OP, { close }));
    runBlur(panel);
  });
});

describe('edit feed pool check', () => {
  it('asks to confirm a saved time, then saves after Confirm time', () => {
    const event = poolWorld();
    const { check, item } = savedCheck(PAST, '15:30');
    const { panel, saved } = mountPool((node, close) => renderPoolCheckForm(node, event, OP, { check, item, close }));
    runEditConfirm(panel, '15:30', { save: () => savePool(panel), saved });
    expect(getById('eventFeedChecks', check.id).time).toBe('15:30');
  });

  it('asks for a time again when the saved date changes and the time is cleared', () => {
    const event = poolWorld();
    const { check, item } = savedCheck(PAST, '15:30');
    const { panel, saved } = mountPool((node, close) => renderPoolCheckForm(node, event, OP, { check, item, close }));
    runNewFlow(panel, { save: () => savePool(panel), saved, closedOver: true, date: OTHER });
    expect(getById('eventFeedChecks', check.id)).toMatchObject({ date: OTHER, time: '14:00' });
  });

  it('confirms the saved time on blur and ignores an empty blur', () => {
    const event = poolWorld();
    const { check, item } = savedCheck(PAST, '15:30');
    const { panel } = mountPool((node, close) => renderPoolCheckForm(node, event, OP, { check, item, close }));
    runEditBlur(panel, '15:30');
  });
});

describe('move feed pool', () => {
  function mountMove() {
    const event = poolWorld();
    const mounted = mountPool((node, close) => renderPoolTransferForm(node, event, OP, {
      close, preselectFeedTypeId: HAY, preselectLocationId: F1,
    }));
    fill(mounted.panel, `[data-testid="pool-move-${HAY}-${F1}"]`, '1');
    fill(mounted.panel, '[data-testid="pool-destination"]', 'storage|shed', 'change');
    return mounted;
  }

  it('asks for a time after the date changes, then saves once a time is entered', () => {
    const { panel, saved } = mountMove();
    runNewFlow(panel, { save: () => savePool(panel), saved, closedOver: true });
    expect(getAll('eventFeedEntries').some((row) => row.kind === 'pool_removal' && String(row.time).startsWith('14:00'))).toBe(true);
  });

  it('confirms a filled time on blur and ignores an empty blur', () => {
    const { panel } = mountMove();
    runBlur(panel);
  });
});

describe('hay delivery add', () => {
  it('asks for a time after the date changes, then saves once a time is entered', () => {
    const event = inlineWorld();
    const mount = mountInline(event);
    runNewFlow(mount, {
      save: () => button(mount, 'Add to event').click(),
      saved: () => getAll('eventFeedEntries').some((row) => row.date === PAST && row.time === '14:00'),
      readState: getFormState,
    });
  });

  it('confirms a filled time on blur and ignores an empty blur', () => {
    const event = inlineWorld();
    const mount = mountInline(event);
    runBlur(mount, { readState: getFormState });
  });
});

describe('hay delivery edit', () => {
  function delivery(event) {
    return seed('eventFeedEntries', Entry, {
      eventId: event.id, locationId: 'pasture', batchId: 'hay-a', sourceLocationId: 'barn',
      date: PAST, time: '15:30', quantity: 2,
    });
  }

  it('asks to confirm a saved time, then saves after Confirm time', () => {
    const event = inlineWorld();
    const entry = delivery(event);
    const mount = mountInline(event, entry);
    runEditConfirm(mount, '15:30', {
      save: () => button(mount, 'Save changes').click(),
      saved: () => !isFormOpen() && getById('eventFeedEntries', entry.id).time === '15:30',
      readState: getFormState,
    });
  });

  it('asks for a time again when the saved date changes and the time is cleared', () => {
    const event = inlineWorld();
    const entry = delivery(event);
    const mount = mountInline(event, entry);
    runNewFlow(mount, {
      save: () => button(mount, 'Save changes').click(),
      saved: () => getById('eventFeedEntries', entry.id).date === OTHER && getById('eventFeedEntries', entry.id).time === '14:00',
      readState: getFormState,
      date: OTHER,
    });
  });

  it('confirms the saved time on blur and ignores an empty blur', () => {
    const event = inlineWorld();
    const entry = delivery(event);
    const mount = mountInline(event, entry);
    runEditBlur(mount, '15:30', { readState: getFormState });
  });
});
