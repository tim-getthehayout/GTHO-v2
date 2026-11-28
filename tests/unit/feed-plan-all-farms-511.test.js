/**
 * #511 — Feed Budget / Feed plan slot under All farms and on farm change.
 * Gap 1: the desktop Feed summary shows the card's no-farm text, not
 * "No plan yet". Gap 2: both screens refresh when userPreferences changes
 * (the active farm), including a pref pulled from another device.
 * No calc, migration or schema change. The All-farms display itself
 * (Af1/Af2/Af3) is not part of this.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { _reset, mergeRemote, setSyncAdapter, add } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { setUnitSystem } from '../../src/utils/preferences.js';
import * as dates from '../../src/utils/date-utils.js';
import { DESKTOP_MIN_WIDTH } from '../../src/utils/layout.js';
import { storedFeedPlanNoFarmText } from '../../src/features/feed/stored-feed-plan-card.js';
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
  mergeRemote('userPreferences', [{ id: 'p1', userId: 'user', activeFarmId: FARM }]);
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
const ALL_FARMS = 'All farms';
const PICK = 'Pick a farm to see the stored-feed plan.';
const tick = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };
const setActiveFarm = (farmId) => mergeRemote('userPreferences', [{
  id: 'p1', userId: 'user', activeFarmId: farmId, updatedAt: new Date(Date.now() + (++stamp) * 1000).toISOString(),
}]);
let stamp = 0;

beforeEach(() => {
  setLocale('en', en);
  _reset();
  document.body.replaceChildren();
  setSyncAdapter(null);
  window.location.hash = '#/';
  getUser.mockReset();
  getUser.mockReturnValue({ id: TIM, email: 'tim@example.com' });
  vi.spyOn(dates, 'getLocalTodayStr').mockReturnValue(TODAY);
});
afterEach(() => {
  setViewport(origWidth);
  vi.restoreAllMocks();
});

describe('#511 gap 1 — desktop Feed summary under All farms', () => {
  it('shares the card\'s no-farm text, not "No plan yet"', () => {
    setViewport(1200);
    seedFarm({ withPlan: false });
    setActiveFarm(null);
    expect(storedFeedPlanNoFarmText()).toBe(PICK);
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderFeedScreen(root);
    expect(q(root, 'feed-plan-summary-text').textContent).toBe(PICK);
    expect(q(root, 'feed-plan-summary-text').textContent).not.toBe('No plan yet');
    expect(q(root, 'feed-open-feed-budget')).toBeTruthy();
    // Same string the Feed Budget card shows under All farms.
    const screen = document.createElement('div');
    document.body.appendChild(screen);
    renderFeedBudgetScreen(screen);
    expect(q(screen, 'feed-stored-plan-card').textContent).toBe(PICK);
  });

  it('with a farm picked and no plan it still says "No plan yet"', () => {
    setViewport(1200);
    seedFarm({ withPlan: false });
    const root = document.createElement('div');
    renderFeedScreen(root);
    expect(q(root, 'feed-plan-summary-text').textContent).toBe('No plan yet');
  });
});

describe('#511 gap 2 — userPreferences refreshes the plan screens', () => {
  it('desktop Feed summary follows the active farm without a re-render', async () => {
    setViewport(1200);
    seedFarm();
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderFeedScreen(root);
    expect(q(root, 'feed-plan-summary-text').textContent).toMatch(/^Season forecast:/);
    setActiveFarm(null);
    await tick();
    expect(q(root, 'feed-plan-summary-text').textContent).toBe(PICK);
    setActiveFarm(FARM);
    await tick();
    expect(q(root, 'feed-plan-summary-text').textContent).toMatch(/^Season forecast:/);
  });

  it('phone Feed plan card follows the active farm', async () => {
    setViewport(500);
    seedFarm();
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderFeedScreen(root);
    expect(q(root, 'feed-forecast')).toBeTruthy();
    setActiveFarm(null);
    await tick();
    expect(q(root, 'feed-stored-plan-card').textContent).toBe(PICK);
    expect(q(root, 'feed-open-feed-budget')).toBeTruthy();
    setActiveFarm(FARM);
    await tick();
    expect(q(root, 'feed-forecast')).toBeTruthy();
  });

  it('Feed Budget screen follows the active farm, e.g. a pref pulled from another device', async () => {
    setViewport(1200);
    seedFarm();
    const screen = document.createElement('div');
    document.body.appendChild(screen);
    renderFeedBudgetScreen(screen);
    expect(q(screen, 'feed-forecast')).toBeTruthy();
    setActiveFarm(null);
    await tick();
    expect(q(screen, 'feed-stored-plan-card').textContent).toBe(PICK);
    expect(q(screen, 'feed-forecast')).toBeNull();
    setActiveFarm(FARM);
    await tick();
    expect(q(screen, 'feed-forecast')).toBeTruthy();
    expect(screen.querySelectorAll('[data-testid="feed-stored-plan-card"]').length).toBe(1);
  });
});
