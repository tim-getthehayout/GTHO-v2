/**
 * #511 — Sf1 + Af1 (LOCKED, Tim t1777s7018): the stored-feed plan surfaces
 * (Feed Budget, phone Feed card, desktop Feed summary) under All farms.
 * Sf1: a single-farm operation resolves to its sole active farm (no
 * user_preferences write) and the header has no "All farms" choice.
 * Af1: multi-farm All farms shows one "Open plan for <farm>" button per active
 * farm. Gap 1: the desktop summary never says "No plan yet" there.
 * Gap 2: the screens refresh on userPreferences and farms.
 * No calc, migration or schema change.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { _reset, mergeRemote, setSyncAdapter, add, getAll, getActiveFarmId } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { setUnitSystem } from '../../src/utils/preferences.js';
import * as dates from '../../src/utils/date-utils.js';
import { DESKTOP_MIN_WIDTH } from '../../src/utils/layout.js';
import { storedFeedPlanNoFarmText, homeStoredFeedPlanTile } from '../../src/features/feed/stored-feed-plan-card.js';
import { resolvePlanFarmId, listActiveFarms } from '../../src/utils/farm-scope.js';
import * as Plan from '../../src/entities/stored-feed-plan.js';
import * as PlanRow from '../../src/entities/stored-feed-plan-row.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as MemberEntity from '../../src/entities/operation-member.js';
import { renderFeedScreen } from '../../src/features/feed/index.js';
import { renderFeedBudgetScreen } from '../../src/features/feed/feed-budget.js';
import '../../src/calcs/core.js';
import '../../src/calcs/feed-forage.js';
import '../../src/calcs/advanced.js';
import '../../src/calcs/capacity.js';

vi.mock('../../src/features/auth/session.js', () => ({
  getUser: vi.fn(),
  logout: vi.fn(),
}));
import { getUser } from '../../src/features/auth/session.js';

const OP = '00000000-0000-4000-8000-0000000507a1';
const FARM = '00000000-0000-4000-8000-0000000507a2';
const LOC = '00000000-0000-4000-8000-0000000507a3';
const GRP = '00000000-0000-4000-8000-0000000507a4';
const CLS = '00000000-0000-4000-8000-0000000507c1';
const FT = '00000000-0000-4000-8000-0000000507f1';
const PLAN = '00000000-0000-4000-8000-0000000507p1';
const TIM = '00000000-0000-4000-8000-0000000507u1';
const TODAY = '2027-01-10';
const PERIOD = { periodStart: '2026-10-01', periodEnd: '2027-09-30' };
const BALE_KG = 500;
const origWidth = window.innerWidth;

function setViewport(width) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
}

function seedFarm({ withPlan = true } = {}) {
  mergeRemote('operations', [{ id: OP, name: 'Op', unitSystem: 'metric' }]);
  setUnitSystem('metric');
  mergeRemote('farms', [{ id: FARM, operationId: OP, name: 'Home' }]);
  mergeRemote('farmSettings', [{
    id: 'fs1', farmId: FARM, operationId: OP, seasonStartMonth: 10, seasonStartDay: 1, seasonEndMonth: 9, seasonEndDay: 30,
  }]);
  mergeRemote('userPreferences', [{ id: 'p1', operationId: OP, userId: TIM, activeFarmId: FARM }]);
  mergeRemote('locations', [{ id: LOC, operationId: OP, farmId: FARM, name: 'Paddock', type: 'land', areaHectares: 4 }]);
  mergeRemote('groups', [{ id: GRP, operationId: OP, name: 'Herd', color: '#000' }]);
  mergeRemote('feedTypes', [{ id: FT, operationId: OP, name: 'Hay', category: 'forage', unit: 'bale', dmPct: 80 }]);
  mergeRemote('animalClasses', [{ id: CLS, operationId: OP, name: 'Cows', species: 'beef_cattle', role: 'cow', dmiPct: 2.5, defaultWeightKg: 500 }]);
  const animals = []; const memberships = []; const weights = [];
  for (let i = 0; i < 10; i += 1) {
    const id = `cow-${i}`;
    animals.push({ id, operationId: OP, classId: CLS, sex: 'female', active: true, cullDate: null });
    memberships.push({ id: `m-${id}`, operationId: OP, groupId: GRP, animalId: id, dateJoined: '2026-09-01', dateLeft: null });
    weights.push({ id: `w-${id}`, operationId: OP, animalId: id, weightKg: 500, recordedAt: '2026-09-01T12:00:00.000Z', source: 'manual' });
  }
  mergeRemote('animals', animals);
  mergeRemote('animalGroupMemberships', memberships);
  mergeRemote('animalWeightRecords', weights);
  mergeRemote('events', [{ id: 'ev-season', operationId: OP, farmId: FARM, dateIn: '2026-09-01', dateOut: null }]);
  mergeRemote('eventPaddockWindows', [{ id: 'pw-season', operationId: OP, eventId: 'ev-season', locationId: LOC, dateOpened: '2026-09-01', dateClosed: null, areaPct: 100 }]);
  mergeRemote('eventGroupWindows', [{ id: 'gw-season', operationId: OP, eventId: 'ev-season', groupId: GRP, dateJoined: '2026-09-01', dateLeft: null, headCount: 0, avgWeightKg: 0 }]);
  mergeRemote('batches', [{
    id: 'b1', operationId: OP, feedTypeId: FT, name: 'Hay b1', quantity: 100, remaining: 100, unit: 'bale',
    weightPerUnitKg: BALE_KG, dmPct: 80, costPerUnit: 40, purchaseDate: null, archived: false,
  }]);
  mergeRemote('batchAdjustments', [{
    id: 'adj1', batchId: 'b1', operationId: OP, previousQty: 0, newQty: 0, delta: 0, reason: 'reconcile', adjustmentDate: '2027-01-05',
  }]);
  if (withPlan) {
    mergeRemote('storedFeedPlans', [Plan.create({ id: PLAN, operationId: OP, farmId: FARM, ...PERIOD })]);
    mergeRemote('storedFeedPlanRows', [PlanRow.create({
      id: 'r1', operationId: OP, planId: PLAN, startDate: PERIOD.periodStart, endDate: PERIOD.periodEnd, plannedPct: 100,
    })]);
  }
}


const q = (root, id) => root.querySelector(`[data-testid="${id}"]`);
const CHOOSE = 'Choose a farm to see its feed budget';
const FARM2 = '00000000-0000-4000-8000-0000000507b2';
const FARM3 = '00000000-0000-4000-8000-0000000507b3';
const tick = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };
let stamp = 0;
const setPref = (farmId) => mergeRemote('userPreferences', [{
  id: 'p1', operationId: OP, userId: TIM, activeFarmId: farmId, updatedAt: new Date(Date.now() + (++stamp) * 1000).toISOString(),
}]);
const addFarm = (id, name, archived = false) => mergeRemote('farms', [{ id, operationId: OP, name, archived }]);
const mount = (render) => {
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(root);
  return root;
};

beforeEach(() => {
  setLocale('en', en);
  _reset();
  document.body.replaceChildren();
  setSyncAdapter(null);
  window.location.hash = '#/';
  stamp = 0;
  getUser.mockReset();
  getUser.mockReturnValue({ id: TIM, email: 'tim@example.com' });
  vi.spyOn(dates, 'getLocalTodayStr').mockReturnValue(TODAY);
});
afterEach(() => {
  setViewport(origWidth);
  vi.restoreAllMocks();
});

async function mountHeader() {
  add('operationMembers', MemberEntity.create({
    id: 'm1', operationId: OP, userId: TIM, displayName: 'Tim', email: 'tim@example.com', role: 'owner', isDev: false,
  }), MemberEntity.validate, MemberEntity.toSupabaseShape, 'operation_members');
  const { renderHeader } = await import('../../src/ui/header.js');
  const app = document.createElement('div');
  document.body.appendChild(app);
  renderHeader(app);
  return app;
}

describe('#511 Sf1 — single-farm operation', () => {
  it('resolves the sole active farm with a null pref, without writing user_preferences', () => {
    seedFarm();
    setPref(null);
    expect(getActiveFarmId()).toBeNull();
    expect(resolvePlanFarmId()).toBe(FARM);
    const before = JSON.stringify(getAll('userPreferences'));
    mount(renderFeedBudgetScreen);
    expect(JSON.stringify(getAll('userPreferences'))).toBe(before);
    expect(getActiveFarmId()).toBeNull();
  });

  it('Feed Budget shows the card for the sole farm, with no choose-farm state', () => {
    setViewport(1200);
    seedFarm();
    setPref(null);
    const screen = mount(renderFeedBudgetScreen);
    expect(q(screen, 'feed-forecast')).toBeTruthy();
    expect(q(screen, 'feed-plan-choose-farm')).toBeNull();
    expect(q(screen, 'feed-plan-edit')).toBeTruthy();
  });

  it('the desktop summary and the phone card use the same resolution', () => {
    seedFarm();
    setPref(null);
    setViewport(1200);
    const desk = mount(renderFeedScreen);
    expect(q(desk, 'feed-plan-summary-text').textContent).toMatch(/^Season forecast:/);
    document.body.replaceChildren();
    setViewport(500);
    const phone = mount(renderFeedScreen);
    expect(q(phone, 'feed-forecast')).toBeTruthy();
    expect(q(phone, 'feed-open-feed-budget')).toBeTruthy();
    // One run-rate panel on the phone: the scorecard hosts it, the banner does not.
    expect(phone.querySelectorAll('[data-testid="feed-run-rate-section"]').length).toBe(1);
  });

  it('the summary says "No plan yet" only for a real farm with no plan', () => {
    setViewport(1200);
    seedFarm({ withPlan: false });
    setPref(null);
    expect(q(mount(renderFeedScreen), 'feed-plan-summary-text').textContent).toBe('No plan yet');
  });

  it('archived farms do not count: one live farm plus an archived one is still single-farm', () => {
    seedFarm();
    addFarm(FARM2, 'Old place', true);
    setPref(null);
    expect(listActiveFarms().map(f => f.id)).toEqual([FARM]);
    expect(resolvePlanFarmId()).toBe(FARM);
  });

  it('the header has no All farms choice and shows the farm name when the pref is null', async () => {
    seedFarm();
    setPref(null);
    const app = await mountHeader();
    expect(q(app, 'header-farm-picker')).toBeNull();
    expect(q(app, 'header-farm-label').textContent).toBe('Home');
    expect(document.body.textContent).not.toContain('All farms');
  });

  it('the header label follows farms and preferences syncing in after mount', async () => {
    seedFarm();
    setPref(null);
    const app = await mountHeader();
    mergeRemote('farms', [{ id: FARM, operationId: OP, name: 'Renamed', archived: false, updatedAt: new Date(Date.now() + 60000).toISOString() }]);
    await tick();
    expect(q(app, 'header-farm-label').textContent).toBe('Renamed');
  });

  it('with two live farms the header keeps the picker and the All farms choice', async () => {
    seedFarm();
    addFarm(FARM2, 'Back forty');
    setPref(null);
    const app = await mountHeader();
    const picker = q(app, 'header-farm-picker');
    expect(picker.textContent).toContain('All farms');
    picker.click();
    expect(q(document.body, 'farm-picker-all')).toBeTruthy();
  });
});

describe('#511 Af1 — multi-farm operation under All farms', () => {
  function seedTwo() {
    seedFarm();
    addFarm(FARM2, 'Back forty');
    addFarm(FARM3, 'Sold farm', true);
    setPref(null);
  }

  it('resolves no farm', () => {
    seedTwo();
    expect(resolvePlanFarmId()).toBeNull();
  });

  it('Feed Budget shows one Open plan button per active farm, none for an archived one', () => {
    setViewport(1200);
    seedTwo();
    const screen = mount(renderFeedBudgetScreen);
    expect(q(screen, 'feed-plan-choose-farm').textContent).toBe(CHOOSE);
    expect(q(screen, `feed-open-plan-${FARM}`).textContent).toBe('Open plan for Home');
    expect(q(screen, `feed-open-plan-${FARM2}`).textContent).toBe('Open plan for Back forty');
    expect(q(screen, `feed-open-plan-${FARM3}`)).toBeNull();
    expect(screen.querySelectorAll('[data-testid^="feed-open-plan-"]').length).toBe(2);
    expect(q(screen, 'feed-forecast')).toBeNull();
  });

  it('a button sets the active farm and the card renders', async () => {
    setViewport(1200);
    seedTwo();
    const screen = mount(renderFeedBudgetScreen);
    q(screen, `feed-open-plan-${FARM}`).click();
    expect(getActiveFarmId()).toBe(FARM);
    await tick();
    expect(q(screen, 'feed-forecast')).toBeTruthy();
    expect(q(screen, 'feed-plan-choose-farm')).toBeNull();
  });

  it('the desktop summary says "Choose a farm to see its feed budget", never "No plan yet", and matches the card', () => {
    setViewport(1200);
    seedTwo();
    const root = mount(renderFeedScreen);
    const text = q(root, 'feed-plan-summary-text').textContent;
    expect(text).toBe(CHOOSE);
    expect(text).not.toBe('No plan yet');
    expect(text).toBe(storedFeedPlanNoFarmText());
    const screen = mount(renderFeedBudgetScreen);
    expect(q(screen, 'feed-plan-choose-farm').textContent).toBe(text);
    expect(q(root, 'feed-open-feed-budget')).toBeTruthy();
  });

  it('the phone Feed card shows the buttons too', () => {
    setViewport(500);
    seedTwo();
    const root = mount(renderFeedScreen);
    expect(root.querySelectorAll('[data-testid^="feed-open-plan-"]').length).toBe(2);
  });
});

describe('#511 Gap 2 — userPreferences and farms refresh the plan screens', () => {
  it('desktop Feed summary follows the active farm without a re-render', async () => {
    setViewport(1200);
    seedFarm();
    addFarm(FARM2, 'Back forty');
    const root = mount(renderFeedScreen);
    expect(q(root, 'feed-plan-summary-text').textContent).toMatch(/^Season forecast:/);
    setPref(null);
    await tick();
    expect(q(root, 'feed-plan-summary-text').textContent).toBe(CHOOSE);
    setPref(FARM);
    await tick();
    expect(q(root, 'feed-plan-summary-text').textContent).toMatch(/^Season forecast:/);
  });

  it('phone Feed plan card follows the active farm', async () => {
    setViewport(500);
    seedFarm();
    addFarm(FARM2, 'Back forty');
    const root = mount(renderFeedScreen);
    expect(q(root, 'feed-forecast')).toBeTruthy();
    setPref(null);
    await tick();
    expect(q(root, 'feed-plan-choose-farm')).toBeTruthy();
    setPref(FARM);
    await tick();
    expect(q(root, 'feed-forecast')).toBeTruthy();
  });

  it('Feed Budget follows the active farm, e.g. a pref pulled from another device', async () => {
    setViewport(1200);
    seedFarm();
    addFarm(FARM2, 'Back forty');
    const screen = mount(renderFeedBudgetScreen);
    expect(q(screen, 'feed-forecast')).toBeTruthy();
    setPref(null);
    await tick();
    expect(q(screen, 'feed-plan-choose-farm')).toBeTruthy();
    setPref(FARM);
    await tick();
    expect(q(screen, 'feed-forecast')).toBeTruthy();
    expect(screen.querySelectorAll('[data-testid="feed-stored-plan-card"]').length).toBe(1);
  });

  it('Feed Budget refreshes when a second farm syncs in under a null pref', async () => {
    setViewport(1200);
    seedFarm();
    setPref(null);
    const screen = mount(renderFeedBudgetScreen);
    expect(q(screen, 'feed-forecast')).toBeTruthy();
    addFarm(FARM2, 'Back forty');
    await tick();
    expect(q(screen, 'feed-plan-choose-farm')).toBeTruthy();
    expect(q(screen, 'feed-forecast')).toBeNull();
  });
});

describe('#511 Sf1 — the Home plan-savings tile is a plan surface', () => {
  const haySnap = { feedTypeId: FT, unitSnapshot: 'bale', weightPerUnitKgSnapshot: BALE_KG, dmPctSnapshot: 80 };
  /** One measured day (2 bales fed, closed next morning) so the season has counted days. */
  function seedMeasuredDay(date, tag) {
    const ev = `ev-${tag}`;
    const next = dates.addDays(date, 1);
    mergeRemote('events', [...getAll('events'), { id: ev, operationId: OP, farmId: FARM, dateIn: date, dateOut: next }]);
    mergeRemote('eventPaddockWindows', [...getAll('eventPaddockWindows'), {
      id: `pw-${tag}`, operationId: OP, eventId: ev, locationId: LOC, dateOpened: date, dateClosed: next, areaPct: 100,
    }]);
    mergeRemote('eventFeedEntries', [...getAll('eventFeedEntries'), {
      id: `fe-${tag}`, operationId: OP, eventId: ev, locationId: LOC, date, quantity: 2, kind: 'inventory_feeding', ...haySnap,
    }]);
    mergeRemote('eventFeedChecks', [...getAll('eventFeedChecks'), {
      id: `fc-${tag}`, operationId: OP, eventId: ev, date: next, time: '00:00', isCloseReading: true,
    }]);
    mergeRemote('eventFeedCheckItems', [...getAll('eventFeedCheckItems'), {
      id: `fci-${tag}`, feedCheckId: `fc-${tag}`, locationId: LOC, batchId: null, remainingQuantity: 0, ...haySnap,
    }]);
  }

  it('computes for the active farm (baseline)', () => {
    seedFarm();
    seedMeasuredDay('2026-10-15', 'oct');
    const tile = homeStoredFeedPlanTile('metric');
    expect(tile.value).not.toBe('\u2014');
    expect(tile.title).toMatch(/^Planned: /);
  });

  it('single-farm operation with a null pref computes for the sole farm, same as the active-farm tile', () => {
    seedFarm();
    seedMeasuredDay('2026-10-15', 'oct');
    const active = homeStoredFeedPlanTile('metric');
    setPref(null);
    expect(getActiveFarmId()).toBeNull();
    const sole = homeStoredFeedPlanTile('metric');
    expect(sole.value).not.toBe('\u2014');
    expect(sole.value).toBe(active.value);
    expect(sole.title).toBe(active.title);
    // Compute-on-read: nothing was written to the preference.
    expect(getActiveFarmId()).toBeNull();
  });

  it('an archived second farm does not stop the sole-farm resolution', () => {
    seedFarm();
    seedMeasuredDay('2026-10-15', 'oct');
    addFarm(FARM2, 'Old place', true);
    setPref(null);
    expect(homeStoredFeedPlanTile('metric').value).not.toBe('\u2014');
  });

  it('multi-farm operation under All farms still shows the dash', () => {
    seedFarm();
    seedMeasuredDay('2026-10-15', 'oct');
    addFarm(FARM2, 'Back forty');
    setPref(null);
    const tile = homeStoredFeedPlanTile('metric');
    expect(tile.value).toBe('\u2014');
    expect(tile.title).toBe('No measured hay days yet');
  });

  it('the Home screen tile follows the same resolution', async () => {
    setViewport(1200);
    seedFarm();
    seedMeasuredDay('2026-10-15', 'oct');
    setPref(null);
    const { renderDashboard } = await import('../../src/features/dashboard/index.js');
    const home = document.createElement('div');
    document.body.appendChild(home);
    renderDashboard(home);
    expect(q(home, 'dashboard-plan-savings').textContent).not.toContain('\u2014');
  });
});
