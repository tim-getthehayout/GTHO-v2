/** Polish batch 809 follow-ups: hidden buttons, empty close observations, Recovery Window, Field Mode labels. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readMainCssSource } from '../helpers/main-css-source.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { _reset, add, getAll, getById, setSyncAdapter } from '../../src/data/store.js';
import { getLocalTodayStr } from '../../src/utils/date-utils.js';
import { openFeedCheckSheet } from '../../src/features/feed/check.js';
import { openMoveWizard } from '../../src/features/events/move-wizard.js';
import { applyPriorWindowEnds } from '../../src/features/events/prior-window-offer.js';
import { openAdvanceStripSheet } from '../../src/features/events/submove.js';
import { renderRecoveryWindow, heightInputToCm, getUnitSystem } from '../../src/features/observations/_shared.js';
import { renderFieldModeHome } from '../../src/features/field-mode/index.js';
import { placeInitialBalance } from '../../src/features/feed/batch-balances.js';
import { inventoryPoolSnapshot } from '../../src/features/feed/pool-ledger.js';
import '../../src/calcs/core.js';
import '../../src/calcs/feed-forage.js';
import * as Operation from '../../src/entities/operation.js';
import * as Farm from '../../src/entities/farm.js';
import * as FarmSetting from '../../src/entities/farm-setting.js';
import * as Location from '../../src/entities/location.js';
import * as EventEntity from '../../src/entities/event.js';
import * as PaddockWindow from '../../src/entities/event-paddock-window.js';
import * as Group from '../../src/entities/group.js';
import * as GroupWindow from '../../src/entities/event-group-window.js';
import * as Animal from '../../src/entities/animal.js';
import * as Membership from '../../src/entities/animal-group-membership.js';
import * as AnimalClass from '../../src/entities/animal-class.js';
import * as FeedType from '../../src/entities/feed-type.js';
import * as Batch from '../../src/entities/batch.js';
import * as Entry from '../../src/entities/event-feed-entry.js';
import * as Check from '../../src/entities/event-feed-check.js';
import * as Item from '../../src/entities/event-feed-check-item.js';
import * as Pref from '../../src/entities/user-preference.js';

vi.mock('../../src/features/auth/session.js', async (original) => ({
  ...(await original()),
  getUser: () => ({ id: 'user-polish-809' }),
}));

const css = readMainCssSource();

const OP = '00000000-0000-0000-0000-000000080901';
const FARM = '00000000-0000-0000-0000-000000080902';
const G5 = '00000000-0000-0000-0000-000000080911';
const G7 = '00000000-0000-0000-0000-000000080913';
const CORRAL = '00000000-0000-0000-0000-000000080914';
const GRAZE = '00000000-0000-0000-0000-000000080915';
const STORED = '00000000-0000-0000-0000-000000080916';
const EVT = '00000000-0000-0000-0000-000000080921';
const PW_GRAZE = '00000000-0000-0000-0000-000000080931';
const PW_STORED = '00000000-0000-0000-0000-000000080932';
const PW_CORRAL = '00000000-0000-0000-0000-000000080933';
const PW_STRIP = '00000000-0000-0000-0000-000000080934';
const GROUP = '00000000-0000-0000-0000-000000080941';
const GW = '00000000-0000-0000-0000-000000080951';
const STRIP_GROUP = '00000000-0000-0000-0000-000000080961';

const NAMED = '11111111-1111-4111-8111-111111111111';
const EIDED = '22222222-2222-4222-8222-222222222222';
const BARE = '33333333-3333-4333-8333-333333333333';
const TAGGED = '44444444-4444-4444-8444-444444444444';

function put(type, entity, data, table) {
  const row = entity.create({ operationId: OP, ...data });
  add(type, row, entity.validate, entity.toSupabaseShape, table);
  return row;
}

function shiftDate(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${dt.getFullYear()}-${mm}-${dd}`;
}

function button(root, text) {
  return [...root.querySelectorAll('button')].find((node) => node.textContent.trim() === text);
}

function fill(root, selector, value, event = 'input') {
  const control = root.querySelector(selector);
  control.value = value;
  control.dispatchEvent(new Event(event, { bubbles: true }));
  return control;
}

function confirmButton(root) {
  return [...root.querySelectorAll('button')].find((node) => node.textContent.includes('Confirm time'));
}

function closeRows() {
  return getAll('paddockObservations').filter((row) => row.type === 'close');
}

function textBits(root) {
  const bits = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    bits.push(node.textContent);
    node = walker.nextNode();
  }
  return bits;
}

function resetDom() {
  setLocale('en', en);
  localStorage.clear();
  _reset();
  document.body.replaceChildren();
  setSyncAdapter({ push: vi.fn(), delete: vi.fn() });
}

function seedShell() {
  resetDom();
  put('operations', Operation, { id: OP, name: 'Op', unitSystem: 'metric' }, 'operations');
  put('farms', Farm, { id: FARM, operationId: OP, name: 'Farm' }, 'farms');
}

function addLoc(id, name, extra = {}) {
  put('locations', Location, {
    id, farmId: FARM, name, type: 'land', landUse: 'pasture', areaHectares: 4, ...extra,
  }, 'locations');
}

describe('hidden buttons', () => {
  it('hides .btn[hidden] and does not add a global hidden override', () => {
    const cardAt = css.indexOf('.card[hidden] { display: none; }');
    const btnAt = css.indexOf('.btn[hidden] { display: none; }');
    expect(cardAt).toBeGreaterThan(-1);
    expect(btnAt).toBeGreaterThan(cardAt);
    expect(css.slice(cardAt, btnAt)).not.toContain('.btn[hidden]');
    expect(css.slice(btnAt, btnAt + 80)).toMatch(/\.btn\[hidden\]\s*\{\s*display:\s*none;\s*\}/);
    expect(css).not.toMatch(/(^|\n)\s*\[hidden\]\s*\{[^}]*display:\s*none\s*!important/);
  });

  it('hides Confirm time once a historical feed pool check time is confirmed, and shows it before that', () => {
    seedShell();
    const event = put('events', EventEntity, { id: EVT, farmId: FARM }, 'events');
    addLoc(G5, 'Yard');
    openFeedCheckSheet(event, OP);
    const panel = document.getElementById('feed-check-sheet-panel');
    fill(panel, '[data-testid="pool-date"]', '2026-11-09', 'change');
    const time = panel.querySelector('[data-testid="pool-time"]');
    time.value = '15:00';
    panel.querySelector('[data-testid="pool-date"]').dispatchEvent(new Event('change', { bubbles: true }));
    const confirm = confirmButton(panel);
    expect(confirm).toBeTruthy();
    expect(confirm.hidden).toBe(false);
    time.dispatchEvent(new Event('input', { bubbles: true }));
    expect(confirm.hidden).toBe(true);
    expect(panel.querySelector('[data-testid="explicit-time"]').textContent).toContain('15:00');
  });

  it('hides form Save while a plausibility warning shows and shows it again after Fix', () => {
    resetDom();
    const plausOp = 'op-polish-809';
    const plausFarm = 'farm-polish-809';
    const eventId = 'evt-polish-809';
    const loc = 'loc-polish-809';
    const store = 'store-polish-809';
    const hay = 'ft-polish-809';
    const batchId = 'batch-polish-809';
    const baleKg = 272.16;
    put('operations', Operation, { id: plausOp, name: 'Op', unitSystem: 'imperial' }, 'operations');
    put('farms', Farm, { id: plausFarm, operationId: plausOp, name: 'Farm' }, 'farms');
    const event = put('events', EventEntity, { id: eventId, operationId: plausOp, farmId: plausFarm }, 'events');
    put('locations', Location, { id: loc, operationId: plausOp, farmId: plausFarm, name: 'Corral', type: 'confinement' }, 'locations');
    put('locations', Location, { id: store, operationId: plausOp, farmId: plausFarm, name: 'Shed', type: 'storage' }, 'locations');
    put('feedTypes', FeedType, { id: hay, operationId: plausOp, name: 'Hay', category: 'forage', unit: 'bale' }, 'feed_types');
    const batch = put('batches', Batch, {
      id: batchId, operationId: plausOp, feedTypeId: hay, name: 'Hay', unit: 'bale', quantity: 10, remaining: 6,
      weightPerUnitKg: baleKg, dmPct: 90,
    }, 'batches');
    placeInitialBalance({ operationId: plausOp, batchId, locationId: store, quantity: 6 });
    put('eventPaddockWindows', PaddockWindow, {
      id: 'pw-polish-809', operationId: plausOp, eventId, locationId: loc, dateOpened: '2026-11-09',
    }, 'event_paddock_windows');
    put('eventGroupWindows', GroupWindow, {
      id: 'gw-polish-809', operationId: plausOp, eventId, groupId: 'grp-polish-809', dateJoined: '2026-11-09', headCount: 22, avgWeightKg: 120,
    }, 'event_group_windows');
    put('animalClasses', AnimalClass, {
      id: 'cls-polish-809', operationId: plausOp, name: 'Ram lambs', species: 'sheep', role: 'growing', defaultWeightKg: 120, dmiPct: 2.5,
    }, 'animal_classes');
    put('animals', Animal, {
      id: 'an-polish-809', operationId: plausOp, classId: 'cls-polish-809', name: 'Rams', sex: 'male', isBulk: true, bulkHeadCount: 22,
    }, 'animals');
    put('animalGroupMemberships', Membership, {
      id: 'mem-polish-809', operationId: plausOp, animalId: 'an-polish-809', groupId: 'grp-polish-809', dateJoined: '2026-11-09',
    }, 'animal_group_memberships');
    put('eventFeedEntries', Entry, {
      id: 'fed-polish-809', operationId: plausOp, eventId, locationId: loc, batchId, date: '2026-11-11', time: '10:00', quantity: 4,
      ...inventoryPoolSnapshot(batch),
    }, 'event_feed_entries');
    for (const [id, date, time, remaining] of [
      ['chk-11-809', '2026-11-11', '14:37', 4],
      ['chk-12-809', '2026-11-12', '15:00', 3.25],
      ['chk-13-809', '2026-11-13', '17:02', 2.25],
      ['chk-16-809', '2026-11-16', '09:12', 0.75],
    ]) {
      put('eventFeedChecks', Check, { id, operationId: plausOp, eventId, date, time }, 'event_feed_checks');
      put('eventFeedCheckItems', Item, {
        id: `item-${id}`, operationId: plausOp, feedCheckId: id, locationId: loc, feedTypeId: hay, batchId: null,
        remainingQuantity: remaining, unitSnapshot: 'bale', weightPerUnitKgSnapshot: baleKg, dmPctSnapshot: 90,
      }, 'event_feed_check_items');
    }
    openFeedCheckSheet(event, plausOp);
    const panel = document.getElementById('feed-check-sheet-panel');
    fill(panel, '[data-testid="pool-date"]', '2026-11-17', 'change');
    fill(panel, '[data-testid="pool-time"]', '12:04');
    const remaining = fill(panel, `[data-testid="pool-remaining-${hay}-${loc}"]`, '0.66');
    button(panel, 'Save').click();
    expect(panel.querySelector('[data-testid="pool-plausibility-warning"]')).toBeTruthy();
    const save = button(panel, 'Save');
    expect(save.hidden).toBe(true);
    panel.querySelector('[data-testid="pool-plausibility-fix"]').click();
    remaining.dispatchEvent(new Event('input', { bubbles: true }));
    expect(save.hidden).toBe(false);
  });
});

describe('empty close observations', () => {
  function seedMove(windows, extraLocations = []) {
    seedShell();
    const opened = shiftDate(getLocalTodayStr(), -10);
    put('farmSettings', FarmSetting, { farmId: FARM, operationId: OP, recoveryRequired: false }, 'farm_settings');
    const locs = new Map();
    for (const win of windows) locs.set(win.locationId, win);
    for (const loc of extraLocations) locs.set(loc.id, loc);
    for (const loc of locs.values()) addLoc(loc.locationId || loc.id, loc.name, loc.extra || {});
    put('events', EventEntity, { id: EVT, farmId: FARM }, 'events');
    for (const win of windows) {
      put('eventPaddockWindows', PaddockWindow, {
        id: win.id, eventId: EVT, locationId: win.locationId, dateOpened: opened, timeOpened: '10:00', areaPct: 100, noPasture: !!win.noPasture,
      }, 'event_paddock_windows');
    }
    put('groups', Group, { id: GROUP, name: 'Herd' }, 'groups');
    put('eventGroupWindows', GroupWindow, {
      id: GW, eventId: EVT, groupId: GROUP, dateJoined: opened, headCount: 1, avgWeightKg: 500,
    }, 'event_group_windows');
    put('animals', Animal, { id: '00000000-0000-0000-0000-000000080971', tagNum: 'Herd', sex: 'female', active: true }, 'animals');
    put('animalGroupMemberships', Membership, {
      animalId: '00000000-0000-0000-0000-000000080971', groupId: GROUP, dateJoined: opened, dateLeft: null,
    }, 'animal_group_memberships');
    return opened;
  }

  function driveNew(destId) {
    const opened = shiftDate(getLocalTodayStr(), -10);
    openMoveWizard({ id: EVT, dateIn: opened, dateOut: null }, OP, FARM);
    document.querySelector('[data-testid="move-wizard-dest-new"]').click();
    document.querySelector('[data-testid="move-wizard-step-1-next"]').click();
    document.querySelector(`[data-testid="location-picker-item-${destId}"]`).click();
    document.querySelector('[data-testid="move-wizard-step-2-next"]').click();
    document.querySelector('[data-testid="move-wizard-save"]').click();
  }

  it('writes no close observation when the Move wizard leaves a confinement source', () => {
    seedMove(
      [{ id: PW_CORRAL, locationId: CORRAL, name: 'Corral', noPasture: false, extra: { type: 'confinement', landUse: null } }],
      [{ id: G7, name: 'G - 7' }],
    );
    driveNew(G7);
    expect(closeRows()).toHaveLength(0);
    expect(getById('eventPaddockWindows', PW_CORRAL).dateClosed).toBeTruthy();
  });

  it('still copies post-graze values onto a confinement window when the payload is not empty', () => {
    seedMove(
      [
        { id: PW_GRAZE, locationId: G5, name: 'G - 5', noPasture: false },
        { id: PW_CORRAL, locationId: CORRAL, name: 'Corral', noPasture: false, extra: { type: 'confinement', landUse: null } },
      ],
      [{ id: G7, name: 'G - 7' }],
    );
    const opened = shiftDate(getLocalTodayStr(), -10);
    openMoveWizard({ id: EVT, dateIn: opened, dateOut: null }, OP, FARM);
    document.querySelector('[data-testid="move-wizard-dest-new"]').click();
    document.querySelector('[data-testid="move-wizard-step-1-next"]').click();
    document.querySelector(`[data-testid="location-picker-item-${G7}"]`).click();
    document.querySelector('[data-testid="move-wizard-step-2-next"]').click();
    const residual = document.querySelector('[data-testid="obs-card-residual-height"]');
    expect(residual).toBeTruthy();
    residual.value = '8';
    document.querySelector('[data-testid="move-wizard-save"]').click();
    const rows = closeRows();
    expect(rows.map((row) => row.sourceId).sort()).toEqual([PW_CORRAL, PW_GRAZE].sort());
    const expected = heightInputToCm('8', getUnitSystem());
    for (const row of rows) expect(row.residualHeightCm).toBeCloseTo(expected, 5);
  });

  it('writes an empty close observation only for the grazing window when a prior stay ends', () => {
    seedShell();
    addLoc(GRAZE, 'Meadow');
    addLoc(STORED, 'Bale field');
    addLoc(CORRAL, 'Corral', { type: 'confinement', landUse: null });
    put('events', EventEntity, { id: EVT, farmId: FARM }, 'events');
    put('eventPaddockWindows', PaddockWindow, {
      id: PW_GRAZE, eventId: EVT, locationId: GRAZE, dateOpened: '2026-11-01', areaPct: 100, noPasture: false,
    }, 'event_paddock_windows');
    put('eventPaddockWindows', PaddockWindow, {
      id: PW_STORED, eventId: EVT, locationId: STORED, dateOpened: '2026-11-01', areaPct: 100, noPasture: true,
    }, 'event_paddock_windows');
    put('eventPaddockWindows', PaddockWindow, {
      id: PW_CORRAL, eventId: EVT, locationId: CORRAL, dateOpened: '2026-11-01', areaPct: 100, noPasture: false,
    }, 'event_paddock_windows');
    put('groups', Group, { id: GROUP, name: 'Herd' }, 'groups');
    const gw = put('eventGroupWindows', GroupWindow, {
      id: GW, eventId: EVT, groupId: GROUP, dateJoined: '2026-11-01', headCount: 1, avgWeightKg: 500,
    }, 'event_group_windows');
    applyPriorWindowEnds([gw], '2026-12-01', '08:00', { operationId: OP });
    expect(getById('eventPaddockWindows', PW_GRAZE).dateClosed).toBe('2026-12-01');
    expect(getById('eventPaddockWindows', PW_STORED).dateClosed).toBe('2026-12-01');
    expect(getById('eventPaddockWindows', PW_CORRAL).dateClosed).toBe('2026-12-01');
    const rows = closeRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].sourceId).toBe(PW_GRAZE);
    expect(rows[0].locationId).toBe(GRAZE);
  });

  function seedStrip({ noPasture = false } = {}) {
    seedShell();
    addLoc(G5, 'Strip paddock');
    put('events', EventEntity, { id: EVT, farmId: FARM }, 'events');
    put('eventPaddockWindows', PaddockWindow, {
      id: PW_STRIP, eventId: EVT, locationId: G5, dateOpened: '2026-01-02', areaPct: 50,
      isStripGraze: true, stripGroupId: STRIP_GROUP, noPasture,
    }, 'event_paddock_windows');
    const wrap = document.createElement('div');
    wrap.id = 'advance-strip-sheet-wrap';
    wrap.className = 'sheet-wrap';
    const panel = document.createElement('div');
    panel.id = 'advance-strip-sheet-panel';
    panel.className = 'sheet-panel';
    wrap.appendChild(panel);
    document.body.appendChild(wrap);
    openAdvanceStripSheet(getById('events', EVT), OP);
    return document.getElementById('advance-strip-sheet-panel');
  }

  it('skips the close observation when Advance Strip leaves a stored-feed strip, and still writes one for a grazing strip', () => {
    const storedPanel = seedStrip({ noPasture: true });
    storedPanel.querySelector('[data-testid="advance-strip-save"]').click();
    expect(closeRows()).toHaveLength(0);
    expect(getById('eventPaddockWindows', PW_STRIP).dateClosed).toBeTruthy();
    expect(getAll('paddockObservations').some((row) => row.type === 'open')).toBe(true);

    const grazingPanel = seedStrip({ noPasture: false });
    grazingPanel.querySelector('[data-testid="advance-strip-save"]').click();
    const rows = closeRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].sourceId).toBe(PW_STRIP);
    expect(getById('eventPaddockWindows', PW_STRIP).dateClosed).toBeTruthy();
  });

  it('skips the close observation when End strip early leaves a stored-feed strip, and still writes one for a grazing strip', () => {
    const storedPanel = seedStrip({ noPasture: true });
    storedPanel.querySelector('[data-testid="advance-strip-end-early"]').click();
    expect(closeRows()).toHaveLength(0);
    expect(getById('eventPaddockWindows', PW_STRIP).dateClosed).toBeTruthy();

    const grazingPanel = seedStrip({ noPasture: false });
    grazingPanel.querySelector('[data-testid="advance-strip-end-early"]').click();
    const rows = closeRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].sourceId).toBe(PW_STRIP);
    expect(getById('eventPaddockWindows', PW_STRIP).dateClosed).toBeTruthy();
  });
});

describe('Recovery Window', () => {
  it('marks both recovery inputs and sizes them in CSS', () => {
    setLocale('en', en);
    const win = renderRecoveryWindow(21, 60);
    for (const input of [win.minInput, win.maxInput]) {
      expect(input.classList.contains('obs-compact-input')).toBe(true);
      expect(input.classList.contains('obs-recovery-input')).toBe(true);
    }
    expect(win.minInput.getAttribute('data-testid')).toBe('obs-card-recovery-min');
    expect(win.maxInput.getAttribute('data-testid')).toBe('obs-card-recovery-max');
    expect(win.minInput.value).toBe('21');
    expect(win.maxInput.value).toBe('60');
    const focusAt = css.indexOf('.obs-compact-input:focus');
    const ruleAt = css.indexOf('.obs-recovery-input {');
    expect(ruleAt).toBeGreaterThan(focusAt);
    const block = css.slice(ruleAt, css.indexOf('}', ruleAt));
    expect(block).toMatch(/flex:\s*1 1 0;/);
    expect(block).toMatch(/min-width:\s*0;/);
    expect(block).toMatch(/max-width:\s*9rem;/);
    expect(css).not.toMatch(/\.obs-card-residual-height[^{]*\{[^}]*max-width:\s*9rem/);
  });
});

describe('Field Mode animal label', () => {
  beforeEach(() => resetDom());

  function openHeat() {
    put('operations', Operation, { id: OP, name: 'Op', unitSystem: 'metric' }, 'operations');
    put('farms', Farm, { id: FARM, operationId: OP, name: 'Farm' }, 'farms');
    put('userPreferences', Pref, {
      userId: 'user-polish-809', fieldModeQuickActions: ['heat'],
    }, 'user_preferences');
    put('groups', Group, { id: GROUP, name: 'Herd' }, 'groups');
    put('animals', Animal, { id: NAMED, name: 'Daisy', sex: 'female', tagNum: null, eid: null }, 'animals');
    put('animals', Animal, { id: EIDED, name: null, sex: 'female', tagNum: null, eid: '982000123456789' }, 'animals');
    put('animals', Animal, { id: BARE, name: null, sex: 'female', tagNum: null, eid: null }, 'animals');
    put('animals', Animal, { id: TAGGED, name: 'Bella', sex: 'female', tagNum: '704', eid: null }, 'animals');
    for (const animalId of [NAMED, TAGGED]) {
      put('animalGroupMemberships', Membership, {
        animalId, groupId: GROUP, dateJoined: '2026-01-02', dateLeft: null,
      }, 'animal_group_memberships');
    }
    const mount = document.createElement('div');
    document.body.appendChild(mount);
    renderFieldModeHome(mount);
    mount.querySelector('[data-testid="field-mode-tile-heat"]').click();
    return document.getElementById('hp-sheet-panel');
  }

  function titles(panel) {
    return [...panel.querySelectorAll('div')].filter((node) => node.style.fontSize === '15px' && node.style.fontWeight === '600' && !node.style.marginBottom);
  }

  function rowFor(panel, title) {
    const node = titles(panel).find((item) => item.textContent === title);
    expect(node).toBeTruthy();
    return node.parentElement.parentElement;
  }

  function openStep2(panel, title) {
    rowFor(panel, title).click();
    return document.getElementById('hp-sheet-panel');
  }

  function stepLabel(panel) {
    const node = [...panel.querySelectorAll('div')].find((item) => item.style.fontSize === '15px' && item.style.fontWeight === '600' && item.style.marginBottom === '12px');
    return node ? node.textContent : '';
  }

  function back(panel) {
    [...panel.querySelectorAll('button')].find((node) => node.textContent.includes('Back')).click();
    return document.getElementById('hp-sheet-panel');
  }

  it('uses tag, name, EID, or Unnamed, and does not repeat the name or show an id slice', () => {
    let panel = openHeat();
    expect(rowFor(panel, 'Daisy').textContent).toContain('Herd');
    expect(rowFor(panel, 'Daisy').textContent.match(/Daisy/g)).toHaveLength(1);
    expect(titles(panel).some((node) => node.textContent === '982000123456789')).toBe(true);
    expect(rowFor(panel, '982000123456789').textContent).not.toContain('Unnamed');
    expect(titles(panel).some((node) => node.textContent === 'Unnamed')).toBe(true);
    expect(rowFor(panel, '704').textContent).toContain('Bella');
    expect(rowFor(panel, '704').textContent).toContain('Herd');
    expect(titles(panel).find((node) => node.textContent === '704')).toBeTruthy();
    const slices = [NAMED, EIDED, BARE, TAGGED].map((id) => id.slice(0, 5));
    const assertClean = (root) => {
      expect(textBits(root).some((bit) => /^A-/.test(bit.trim()))).toBe(false);
      for (const slice of slices) expect(root.textContent).not.toContain(slice);
    };
    assertClean(panel);

    panel = openStep2(panel, 'Daisy');
    expect(stepLabel(panel)).toBe('Daisy');
    assertClean(panel);
    panel = back(panel);

    panel = openStep2(panel, '982000123456789');
    expect(stepLabel(panel)).toBe('982000123456789');
    expect(stepLabel(panel)).not.toContain('Unnamed');
    assertClean(panel);
    panel = back(panel);

    panel = openStep2(panel, 'Unnamed');
    expect(stepLabel(panel)).toBe('Unnamed');
    assertClean(panel);
    panel = back(panel);

    panel = openStep2(panel, '704');
    expect(stepLabel(panel)).toBe('704 \u2014 Bella');
    expect(stepLabel(panel).match(/Bella/g)).toHaveLength(1);
    assertClean(panel);
  });
});
