/** @file Event Detail feed history: newest first, latest 3, independent toggles. */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { readMainCssSource } from '../../helpers/main-css-source.js';
import { _reset, add, remove, update } from '../../../src/data/store.js';
import { setLocale } from '../../../src/i18n/i18n.js';
import enLocale from '../../../src/i18n/locales/en.json';
import '../../../src/calcs/core.js';
import { openEventDetailSheet, closeEventDetailSheet } from '../../../src/features/events/detail.js';
import * as OperationEntity from '../../../src/entities/operation.js';
import * as FarmEntity from '../../../src/entities/farm.js';
import * as FarmSettingEntity from '../../../src/entities/farm-setting.js';
import * as EventEntity from '../../../src/entities/event.js';
import * as LocationEntity from '../../../src/entities/location.js';
import * as BatchEntity from '../../../src/entities/batch.js';
import * as FeedTypeEntity from '../../../src/entities/feed-type.js';
import * as FeedEntryEntity from '../../../src/entities/event-feed-entry.js';
import * as FeedCheckEntity from '../../../src/entities/event-feed-check.js';
import * as FeedCheckItemEntity from '../../../src/entities/event-feed-check-item.js';

const OP = '00000000-0000-4000-8000-0000000000aa';
const FARM = '00000000-0000-4000-8000-0000000000bb';
const EVT = '00000000-0000-4000-8000-0000000000c1';
const LOC = '00000000-0000-4000-8000-0000000001a1';
const FT = '00000000-0000-4000-8000-0000000000f1';
const BATCH = '00000000-0000-4000-8000-0000000000b1';

beforeAll(() => setLocale('en', enLocale));

beforeEach(() => {
  closeEventDetailSheet();
  _reset();
  localStorage.clear();
  document.body.innerHTML = '';
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  add('events', EventEntity.create({
    id: EVT, operationId: OP, farmId: FARM, dateOut: null,
  }), EventEntity.validate, EventEntity.toSupabaseShape, 'events');
  add('locations', LocationEntity.create({ id: LOC, operationId: OP, farmId: FARM, name: 'North' }),
    LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
  add('feedTypes', FeedTypeEntity.create({ id: FT, operationId: OP, name: 'Hay', category: 'forage', unit: 'bale' }),
    FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
  add('batches', BatchEntity.create({
    id: BATCH, operationId: OP, feedTypeId: FT, name: 'Barn hay',
    unit: 'bale', quantity: 20, remaining: 20, weightPerUnitKg: 20, dmPct: 85,
  }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
});

afterEach(() => {
  closeEventDetailSheet();
  document.body.innerHTML = '';
});

function openDetail() {
  openEventDetailSheet({ id: EVT }, OP, FARM);
}

function entryIdFor(day) {
  return `10000000-0000-4000-8000-${String(day).padStart(12, '0')}`;
}

function addEntry(overrides = {}) {
  const day = overrides.day || 1;
  const id = overrides.id || entryIdFor(day);
  const date = overrides.date || `2026-04-${String(day).padStart(2, '0')}`;
  return add('eventFeedEntries', FeedEntryEntity.create({
    id,
    operationId: OP,
    eventId: EVT,
    batchId: BATCH,
    locationId: LOC,
    date,
    time: overrides.time === undefined ? '09:00' : overrides.time,
    quantity: overrides.quantity || day,
    entryType: overrides.entryType || 'delivery',
    kind: overrides.kind || null,
    destinationType: overrides.destinationType ?? null,
    createdAt: overrides.createdAt || `${date}T09:00:00.000Z`,
  }), FeedEntryEntity.validate, FeedEntryEntity.toSupabaseShape, 'event_feed_entries');
}

function seedEntries(count) {
  const ids = [];
  for (let day = 1; day <= count; day += 1) {
    ids.push(addEntry({ day }).id);
  }
  return ids;
}

function addCheck(overrides = {}) {
  const day = overrides.day || 1;
  const id = overrides.id || `20000000-0000-4000-8000-${String(day).padStart(12, '0')}`;
  const date = overrides.date || `2026-05-${String(day).padStart(2, '0')}`;
  return add('eventFeedChecks', FeedCheckEntity.create({
    id,
    operationId: OP,
    eventId: EVT,
    date,
    time: overrides.time === undefined ? '09:00' : overrides.time,
    createdAt: overrides.createdAt || `${date}T09:00:00.000Z`,
  }), FeedCheckEntity.validate, FeedCheckEntity.toSupabaseShape, 'event_feed_checks');
}

function addItem(checkId, itemId, quantity = 1) {
  return add('eventFeedCheckItems', FeedCheckItemEntity.create({
    id: itemId,
    operationId: OP,
    feedCheckId: checkId,
    batchId: BATCH,
    locationId: LOC,
    remainingQuantity: quantity,
  }), FeedCheckItemEntity.validate, FeedCheckItemEntity.toSupabaseShape, 'event_feed_check_items');
}

function seedChecks(count) {
  const checks = [];
  for (let day = 1; day <= count; day += 1) {
    const check = addCheck({ day });
    const item = addItem(check.id, `30000000-0000-4000-8000-${String(day).padStart(12, '0')}`, day);
    checks.push({ check, item });
  }
  return checks;
}

function extraItemId(n) {
  return `31000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

function checkRowCount() {
  return document.querySelectorAll('[data-testid="detail-feed-check-row"]').length;
}

function entryRowCount() {
  return document.querySelectorAll('[data-testid="detail-feed-entry-row"]').length;
}

function entryIds() {
  return [...document.querySelectorAll('[data-testid="detail-feed-entry-row"]')]
    .map(row => row.getAttribute('data-entry-id'));
}

function checkRows() {
  return [...document.querySelectorAll('[data-testid="detail-feed-check-row"]')].map(row => ({
    checkId: row.getAttribute('data-check-id'),
    itemId: row.getAttribute('data-item-id'),
  }));
}

function entriesToggle() {
  return document.querySelector('[data-testid="detail-feed-entries-toggle"]');
}

function checksToggle() {
  return document.querySelector('[data-testid="detail-feed-checks-toggle"]');
}

function follows(earlier, later) {
  expect(earlier).toBeTruthy();
  expect(later).toBeTruthy();
  expect(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

describe('Event Detail feed entries history', () => {
  it('shows the empty hint and no toggle when there are no entries', () => {
    openDetail();
    const section = document.querySelector('[data-testid="detail-feed-entries"]');
    expect(section.textContent).toContain('No feed delivered.');
    expect(entriesToggle()).toBeNull();
    expect(entryIds()).toEqual([]);
    expect(document.getElementById('detail-feed-entries-list')).toBeTruthy();
  });

  it('shows one entry, newest time text unchanged, and no toggle', () => {
    const saved = addEntry({ day: 4, time: null });
    openDetail();
    expect(entriesToggle()).toBeNull();
    expect(entryIds()).toEqual([saved.id]);
    expect(document.querySelector('[data-testid="detail-feed-entry-row"]').textContent).toContain('00:00');
  });

  it('shows three entries newest first and no toggle', () => {
    const ids = seedEntries(3);
    openDetail();
    expect(entriesToggle()).toBeNull();
    expect(entryIds()).toEqual([ids[2], ids[1], ids[0]]);
  });

  it('shows the latest 3 of 4 and of 6, then expands and collapses', () => {
    const four = seedEntries(4);
    openDetail();
    let toggle = entriesToggle();
    expect(entryIds()).toEqual([four[3], four[2], four[1]]);
    expect(toggle.textContent).toContain('Show all 4 feed entries');
    expect(toggle.querySelector('[aria-hidden="true"]').textContent).toBe('▾ ');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('type')).toBe('button');
    expect(toggle.getAttribute('aria-controls')).toBe('detail-feed-entries-list');
    expect(document.getElementById(toggle.getAttribute('aria-controls'))).toBe(document.getElementById('detail-feed-entries-list'));
    follows(document.getElementById('detail-feed-entries-list'), toggle);
    follows(toggle, document.querySelector('[data-testid="feed-entry-inline-form"]'));
    const move = [...document.querySelectorAll('[data-testid="detail-feed-entries"] button')]
      .find(button => button.textContent === 'Move feed out');
    follows(toggle, move);

    toggle.click();
    expect(entryIds()).toEqual([four[3], four[2], four[1], four[0]]);
    toggle = entriesToggle();
    expect(toggle.textContent).toContain('Show latest 3');
    expect(toggle.querySelector('[aria-hidden="true"]').textContent).toBe('▴ ');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    toggle.click();
    expect(entryIds()).toEqual([four[3], four[2], four[1]]);
    expect(entriesToggle().getAttribute('aria-expanded')).toBe('false');

    closeEventDetailSheet();
    document.body.innerHTML = '';
    _reset();
    add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'imperial' }),
      OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
    add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
      FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
    add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
      FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
    add('events', EventEntity.create({ id: EVT, operationId: OP, farmId: FARM, dateOut: null }),
      EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    add('locations', LocationEntity.create({ id: LOC, operationId: OP, farmId: FARM, name: 'North' }),
      LocationEntity.validate, LocationEntity.toSupabaseShape, 'locations');
    add('feedTypes', FeedTypeEntity.create({ id: FT, operationId: OP, name: 'Hay', category: 'forage', unit: 'bale' }),
      FeedTypeEntity.validate, FeedTypeEntity.toSupabaseShape, 'feed_types');
    add('batches', BatchEntity.create({
      id: BATCH, operationId: OP, feedTypeId: FT, name: 'Barn hay',
      unit: 'bale', quantity: 20, remaining: 20, weightPerUnitKg: 20, dmPct: 85,
    }), BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
    const six = seedEntries(6);
    openDetail();
    expect(entryIds()).toEqual([six[5], six[4], six[3]]);
    expect(entriesToggle().textContent).toContain('Show all 6 feed entries');
    expect(entriesToggle().getAttribute('aria-expanded')).toBe('false');
  });

  it('shows 3 of 7 feed entries, then all 7, then 3 again', () => {
    seedEntries(7);
    openDetail();
    expect(entryRowCount()).toBe(3);
    entriesToggle().click();
    expect(entryRowCount()).toBe(7);
    entriesToggle().click();
    expect(entryRowCount()).toBe(3);
  });

  it('keeps a plain removal out of the displayed count', () => {
    const ids = seedEntries(3);
    addEntry({
      id: '10000000-0000-4000-8000-000000000099',
      date: '2026-04-20',
      time: '12:00',
      entryType: 'removal',
      kind: null,
      destinationType: 'batch',
      quantity: 1,
    });
    openDetail();
    expect(entriesToggle()).toBeNull();
    expect(entryIds()).toEqual([ids[2], ids[1], ids[0]]);
  });
});

describe('Event Detail feed checks history', () => {
  it('shows the empty hint and no toggle when there are no checks', () => {
    openDetail();
    const section = document.querySelector('[data-testid="detail-feed-checks"]');
    expect(section.textContent).toContain('No feed checks recorded.');
    expect(checksToggle()).toBeNull();
    expect(checkRows()).toEqual([]);
  });

  it('shows one check and does not invent a 00:00 clock', () => {
    const check = addCheck({ day: 2, time: null });
    const item = addItem(check.id, '30000000-0000-4000-8000-000000000002');
    openDetail();
    expect(checksToggle()).toBeNull();
    expect(checkRows()).toEqual([{ checkId: check.id, itemId: item.id }]);
    expect(document.querySelector('[data-testid="detail-feed-check-row"]').textContent).not.toContain('00:00');
  });

  it('shows three checks newest first and no toggle', () => {
    const checks = seedChecks(3);
    openDetail();
    expect(checksToggle()).toBeNull();
    expect(checkRows().map(row => row.checkId)).toEqual([
      checks[2].check.id, checks[1].check.id, checks[0].check.id,
    ]);
  });

  it('counts a multi-item check once and collapses to the latest 3 rows', () => {
    const checks = seedChecks(4);
    const secondItem = addItem(checks[2].check.id, '30000000-0000-4000-8000-000000000032', 2);
    addCheck({ id: '20000000-0000-4000-8000-000000000099', date: '2026-05-20', time: '18:00' });
    openDetail();
    const toggle = checksToggle();
    const collapsed = [
      { checkId: checks[3].check.id, itemId: checks[3].item.id },
      { checkId: checks[2].check.id, itemId: checks[2].item.id },
      { checkId: checks[2].check.id, itemId: secondItem.id },
    ];
    expect(toggle.textContent).toContain('Show all 4 feed checks');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('type')).toBe('button');
    expect(toggle.getAttribute('aria-controls')).toBe('detail-feed-checks-list');
    expect(document.getElementById('detail-feed-checks-list').contains(toggle)).toBe(false);
    follows(document.getElementById('detail-feed-checks-list'), toggle);
    follows(toggle, document.querySelector('[data-testid="detail-feed-check"]'));
    expect(checkRowCount()).toBe(3);
    expect(checkRows()).toEqual(collapsed);

    toggle.click();
    expect(checksToggle().textContent).toContain('Show latest 3');
    expect(checksToggle().getAttribute('aria-expanded')).toBe('true');
    expect(checkRowCount()).toBe(5);
    expect(checkRows().map(row => row.itemId)).toEqual([
      checks[3].item.id,
      checks[2].item.id,
      secondItem.id,
      checks[1].item.id,
      checks[0].item.id,
    ]);
    checksToggle().click();
    expect(checkRowCount()).toBe(3);
    expect(checkRows()).toEqual(collapsed);
    expect(checksToggle().getAttribute('aria-expanded')).toBe('false');
  });

  it('shows 3 of 7 one-item checks, then all 7, then 3 again', () => {
    const checks = seedChecks(7);
    openDetail();
    const newest = [checks[6].check.id, checks[5].check.id, checks[4].check.id];
    expect(checkRowCount()).toBe(3);
    expect(checkRows().map(row => row.checkId)).toEqual(newest);
    checksToggle().click();
    expect(checkRowCount()).toBe(7);
    checksToggle().click();
    expect(checkRowCount()).toBe(3);
    expect(checkRows().map(row => row.checkId)).toEqual(newest);
  });

  it('collapses 7 multi-line checks (11 rows) to the 3 newest rows, then 11, then 3', () => {
    const checks = seedChecks(7);
    const newest = checks[6];
    const second = checks[5];
    const third = checks[4];
    const newestExtras = [
      addItem(newest.check.id, extraItemId(71), 2),
      addItem(newest.check.id, extraItemId(72), 3),
    ];
    const secondExtra = addItem(second.check.id, extraItemId(61), 2);
    const thirdExtra = addItem(third.check.id, extraItemId(51), 2);
    openDetail();
    const collapsed = [
      { checkId: newest.check.id, itemId: newest.item.id },
      { checkId: newest.check.id, itemId: newestExtras[0].id },
      { checkId: newest.check.id, itemId: newestExtras[1].id },
    ];
    expect(checkRowCount()).toBe(3);
    expect(checkRows()).toEqual(collapsed);
    expect(checksToggle().textContent).toContain('Show all 7 feed checks');
    checksToggle().click();
    expect(checkRowCount()).toBe(11);
    expect(checkRows().map(row => row.itemId)).toEqual([
      newest.item.id,
      newestExtras[0].id,
      newestExtras[1].id,
      second.item.id,
      secondExtra.id,
      third.item.id,
      thirdExtra.id,
      checks[3].item.id,
      checks[2].item.id,
      checks[1].item.id,
      checks[0].item.id,
    ]);
    checksToggle().click();
    expect(checkRowCount()).toBe(3);
    expect(checkRows()).toEqual(collapsed);
  });

  it('splits a check at the fold and restores the original order when expanded', () => {
    const checks = seedChecks(2);
    const newestExtra = addItem(checks[1].check.id, extraItemId(22), 2);
    const olderExtra = addItem(checks[0].check.id, extraItemId(12), 2);
    openDetail();
    const collapsed = [
      { checkId: checks[1].check.id, itemId: checks[1].item.id },
      { checkId: checks[1].check.id, itemId: newestExtra.id },
      { checkId: checks[0].check.id, itemId: checks[0].item.id },
    ];
    expect(checkRowCount()).toBe(3);
    expect(checkRows()).toEqual(collapsed);
    checksToggle().click();
    expect(checkRowCount()).toBe(4);
    expect(checkRows()).toEqual([
      ...collapsed,
      { checkId: checks[0].check.id, itemId: olderExtra.id },
    ]);
  });

  it('shows the toggle when 2 checks have 4 rows, and the label still counts checks', () => {
    const checks = seedChecks(2);
    const newestExtra = addItem(checks[1].check.id, extraItemId(22), 2);
    const olderExtra = addItem(checks[0].check.id, extraItemId(12), 2);
    openDetail();
    const toggle = checksToggle();
    expect(toggle).toBeTruthy();
    expect(toggle.textContent).toBe('▾ Show all 2 feed checks');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(checkRowCount()).toBe(3);
    expect(checkRows()).toEqual([
      { checkId: checks[1].check.id, itemId: checks[1].item.id },
      { checkId: checks[1].check.id, itemId: newestExtra.id },
      { checkId: checks[0].check.id, itemId: checks[0].item.id },
    ]);
    toggle.click();
    expect(checkRowCount()).toBe(4);
    expect(checkRows().map(row => row.itemId)).toEqual([
      checks[1].item.id,
      newestExtra.id,
      checks[0].item.id,
      olderExtra.id,
    ]);
    checksToggle().click();
    expect(checkRowCount()).toBe(3);
    expect(checksToggle().textContent).toBe('▾ Show all 2 feed checks');
    expect(checksToggle().getAttribute('aria-expanded')).toBe('false');
  });

  it('hides the toggle when 3 or fewer rows are displayed and shows every row', () => {
    const checks = seedChecks(2);
    const extra = addItem(checks[1].check.id, extraItemId(21), 2);
    openDetail();
    expect(checksToggle()).toBeNull();
    expect(checkRowCount()).toBe(3);
    expect(checkRows()).toEqual([
      { checkId: checks[1].check.id, itemId: checks[1].item.id },
      { checkId: checks[1].check.id, itemId: extra.id },
      { checkId: checks[0].check.id, itemId: checks[0].item.id },
    ]);
  });

  it('shows a timed check clock and still lists the newer check first', () => {
    const earlier = addCheck({ day: 1, time: '15:45' });
    addItem(earlier.id, '30000000-0000-4000-8000-000000000011');
    const later = addCheck({ day: 2, time: '08:05' });
    addItem(later.id, '30000000-0000-4000-8000-000000000012');
    openDetail();
    expect(checkRows().map(row => row.checkId)).toEqual([later.id, earlier.id]);
    const text = [...document.querySelectorAll('[data-testid="detail-feed-check-row"]')].map(row => row.textContent);
    expect(text[1]).toContain('15:45');
    expect(text[0]).toContain('08:05');
  });
});

describe('Event Detail feed history toggles', () => {
  it('toggles entries and checks independently', () => {
    const entries = seedEntries(4);
    const checks = seedChecks(4);
    openDetail();
    entriesToggle().click();
    expect(entryIds()).toEqual([entries[3], entries[2], entries[1], entries[0]]);
    expect(entriesToggle().getAttribute('aria-expanded')).toBe('true');
    expect(checksToggle().getAttribute('aria-expanded')).toBe('false');
    expect(checkRows().map(row => row.checkId)).toEqual([
      checks[3].check.id, checks[2].check.id, checks[1].check.id,
    ]);

    checksToggle().click();
    expect(checksToggle().getAttribute('aria-expanded')).toBe('true');
    expect(checkRows()).toHaveLength(4);
    expect(entriesToggle().getAttribute('aria-expanded')).toBe('true');
    expect(entryIds()).toHaveLength(4);
  });

  it('keeps the entries list expanded when a newer entry is added, and drops the toggle at 3', async () => {
    const ids = seedEntries(4);
    openDetail();
    entriesToggle().click();
    const added = addEntry({
      id: '10000000-0000-4000-8000-000000000088',
      date: '2026-04-20',
      time: '11:00',
      createdAt: '2026-04-20T11:00:00.000Z',
      quantity: 2,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(entriesToggle().getAttribute('aria-expanded')).toBe('true');
    expect(entriesToggle().textContent).toContain('Show latest 3');
    expect(entryIds()[0]).toBe(added.id);
    expect(entryIds()).toHaveLength(5);

    remove('eventFeedEntries', added.id, 'event_feed_entries');
    remove('eventFeedEntries', ids[3], 'event_feed_entries');
    await Promise.resolve();
    await Promise.resolve();
    expect(entriesToggle()).toBeNull();
    expect(entryIds()).toEqual([ids[2], ids[1], ids[0]]);
  });

  it('collapses again when the sheet is opened again', () => {
    const ids = seedEntries(4);
    openDetail();
    entriesToggle().click();
    expect(entriesToggle().getAttribute('aria-expanded')).toBe('true');
    closeEventDetailSheet();
    openDetail();
    expect(entriesToggle().getAttribute('aria-expanded')).toBe('false');
    expect(entriesToggle().textContent).toContain('Show all 4 feed entries');
    expect(entryIds()).toEqual([ids[3], ids[2], ids[1]]);
  });

  it('leaves keyboard focus on the toggle after it is pressed', () => {
    seedEntries(4);
    openDetail();
    entriesToggle().focus();
    entriesToggle().click();
    const expanded = entriesToggle();
    expect(document.activeElement).toBe(expanded);
    expect(expanded.getAttribute('aria-expanded')).toBe('true');
    expanded.click();
    const collapsed = entriesToggle();
    expect(document.activeElement).toBe(collapsed);
    expect(collapsed.getAttribute('aria-expanded')).toBe('false');
  });

  it('uses the same latest-3 rules on a closed event', () => {
    update('events', EVT, { dateOut: '2026-04-30' },
      EventEntity.validate, EventEntity.toSupabaseShape, 'events');
    seedEntries(4);
    seedChecks(4);
    openDetail();
    expect(entriesToggle().textContent).toContain('Show all 4 feed entries');
    expect(checksToggle().textContent).toContain('Show all 4 feed checks');
    expect(document.querySelector('[data-testid="detail-add-feed"]')).toBeNull();
    expect(document.querySelector('[data-testid="detail-feed-check"]')).toBeNull();
    expect([...document.querySelectorAll('button')].some(button => button.textContent === 'Move feed out')).toBe(false);
  });
});

describe('feed history toggle CSS', () => {
  it('places a 44px focusable toggle before setup chat and the milk page, and leaves the file ending in place', () => {
    const css = readMainCssSource();
    const at = css.indexOf('.feed-history-toggle {');
    const focusAt = css.indexOf('.feed-history-toggle:focus-visible');
    const setupAt = css.indexOf('.setup-chat-panel');
    const milkAt = css.indexOf('#494 Milk page');
    expect(at).toBeGreaterThan(-1);
    expect(focusAt).toBeGreaterThan(at);
    expect(at).toBeLessThan(setupAt);
    expect(focusAt).toBeLessThan(milkAt);
    const block = css.slice(at, css.indexOf('/* OI-0325'));
    expect(block).toContain('min-height: 44px');
    expect(block).toContain('outline: 2px solid var(--green)');
    expect(block).toContain('outline-offset: 2px');
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    const tail = css.trimEnd();
    const floor = tail.lastIndexOf('/* Mobile polish: iOS Safari zooms the page');
    expect(floor).toBeGreaterThan(css.lastIndexOf('.agc-wrap'));
    expect(tail.slice(floor)).toMatch(/font-size: 16px !important;/);
    expect(tail.slice(floor).trimEnd().endsWith('}')).toBe(true);
  });
});
