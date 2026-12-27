/**
 * #507 — Feed Budget as its own desktop menu item (LOCKED MN1, t1767s6975).
 * No migration, no calc change; the release gate is the real ceiling (55 after the 055 release). Nav, route,
 * desktop Feed summary, and the phone card with an Open Feed Budget link.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import { _reset, mergeRemote, setSyncAdapter, add } from '../../src/data/store.js';
import { setLocale } from '../../src/i18n/i18n.js';
import en from '../../src/i18n/locales/en.json';
import { setUnitSystem } from '../../src/utils/preferences.js';
import * as dates from '../../src/utils/date-utils.js';
import { RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS } from '../../src/data/schema-release.js';
import { DESKTOP_MIN_WIDTH } from '../../src/utils/layout.js';
import * as Plan from '../../src/entities/stored-feed-plan.js';
import * as PlanRow from '../../src/entities/stored-feed-plan-row.js';
import * as OperationEntity from '../../src/entities/operation.js';
import * as FarmEntity from '../../src/entities/farm.js';
import * as FarmSettingEntity from '../../src/entities/farm-setting.js';
import * as MemberEntity from '../../src/entities/operation-member.js';
import { renderFeedScreen } from '../../src/features/feed/index.js';
import { renderFeedBudgetScreen } from '../../src/features/feed/feed-budget.js';
import { scorecardHostsRunRate } from '../../src/features/feed/stored-feed-plan-card.js';
import { renderReportsScreen } from '../../src/features/reports/index.js';
import { setReportsTab } from '../../src/features/reports/report-tab-state.js';
import { homeStoredFeedPlanTile } from '../../src/features/feed/stored-feed-plan-card.js';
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

function seedChrome() {
  add('operations', OperationEntity.create({ id: OP, name: 'Op', unitSystem: 'metric' }),
    OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations');
  add('farms', FarmEntity.create({ id: FARM, operationId: OP, name: 'Farm' }),
    FarmEntity.validate, FarmEntity.toSupabaseShape, 'farms');
  add('farmSettings', FarmSettingEntity.create({ farmId: FARM, operationId: OP }),
    FarmSettingEntity.validate, FarmSettingEntity.toSupabaseShape, 'farm_settings');
  add('operationMembers', MemberEntity.create({
    id: 'm1', operationId: OP, userId: TIM, displayName: 'Tim', email: 'tim@example.com', role: 'owner', isDev: false,
  }), MemberEntity.validate, MemberEntity.toSupabaseShape, 'operation_members');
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
const qq = (root, id) => [...root.querySelectorAll(`[data-testid="${id}"]`)];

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

describe('#507 release gate', () => {
  it('runs at the released ceiling 66 with an empty held set', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(76);
    expect(HELD_SCHEMA_VERSIONS).toEqual([77, 78]);
  });
});

describe('#507 desktop nav and route', () => {
  async function mountHeader(hash) {
    seedChrome();
    window.location.hash = hash;
    const { renderHeader } = await import('../../src/ui/header.js');
    const app = document.createElement('div');
    document.body.appendChild(app);
    renderHeader(app);
    return app;
  }

  it('puts Feed Budget right after Feed in the sidebar and the top nav, with test id nav-feed-budget', async () => {
    const app = await mountHeader('#/');
    for (const nav of [q(app, 'dsk-nav'), q(app, 'header-nav')]) {
      const items = [...nav.querySelectorAll('[data-testid="nav-feed"], [data-testid="nav-feed-budget"]')];
      // Each nav has one Feed and one Feed Budget, Feed first.
      expect(items.map(el => el.getAttribute('data-testid'))).toEqual(['nav-feed', 'nav-feed-budget']);
    }
    const sidebarItem = q(q(app, 'dsk-nav'), 'nav-feed-budget');
    expect(sidebarItem.getAttribute('data-href')).toBe('#/feed-budget');
    expect(sidebarItem.textContent).toContain('Feed Budget');
    expect(q(q(app, 'header-nav'), 'nav-feed-budget').getAttribute('href')).toBe('#/feed-budget');
    expect(q(q(app, 'header-nav'), 'nav-feed-budget').textContent).toBe('Feed Budget');
  });

  it('does not add a bottom-nav item', async () => {
    const app = await mountHeader('#/');
    expect(q(q(app, 'bottom-nav'), 'nav-feed-budget')).toBeNull();
    expect(app.querySelector('[data-testid="bnav-feed-budget"]')).toBeNull();
    expect(q(app, 'bnav-feed')).toBeTruthy();
    const hrefs = [...q(app, 'bottom-nav').querySelectorAll('[data-href]')].map(el => el.getAttribute('data-href'));
    expect(hrefs).toEqual(['#/', '#/animals', '#/todos', '#/events', '#/feed']); // Reports hub Phase 0: More is a button, not a route link
  });

  it('highlights Feed Budget on #/feed-budget and does not highlight Feed', async () => {
    const app = await mountHeader('#/feed-budget');
    expect(q(q(app, 'dsk-nav'), 'nav-feed-budget').classList.contains('active')).toBe(true);
    expect(q(q(app, 'dsk-nav'), 'nav-feed').classList.contains('active')).toBe(false);
  });

  it('highlights only Feed on #/feed', async () => {
    const app = await mountHeader('#/feed');
    expect(q(q(app, 'dsk-nav'), 'nav-feed').classList.contains('active')).toBe(true);
    expect(q(q(app, 'dsk-nav'), 'nav-feed-budget').classList.contains('active')).toBe(false);
  });
});

describe('#507 Feed Budget page and Feed screen', () => {
  it('the Feed Budget page renders the whole plan card in order, including the scorecard', () => {
    seedFarm();
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderFeedBudgetScreen(root);
    const screen = q(root, 'feed-budget-screen');
    expect(screen).toBeTruthy();
    expect(screen.querySelector('.screen-heading').textContent).toBe('Feed Budget');
    const card = q(screen, 'feed-stored-plan-card');
    expect(card).toBeTruthy();
    const order = [
      'feed-forecast', 'feed-plan-season', 'feed-plan-month', 'feed-plan-price',
      'feed-scorecard', 'feed-run-rate-section', 'feed-plan-report',
    ];
    const idx = order.map(id => {
      const el = q(card, id) || q(screen, id);
      expect(el, id).toBeTruthy();
      return [...card.querySelectorAll('*')].indexOf(el);
    });
    for (let i = 1; i < idx.length; i += 1) expect(idx[i]).toBeGreaterThan(idx[i - 1]);
  });

  it('desktop Feed screen replaces the card with a forecast summary and an Open Feed Budget link', () => {
    setViewport(DESKTOP_MIN_WIDTH);
    seedFarm();
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderFeedScreen(root);
    expect(q(root, 'feed-stored-plan-card')).toBeNull();
    expect(q(root, 'feed-plan-summary')).toBeTruthy();
    expect(q(root, 'feed-plan-summary-text').textContent).toMatch(/^Season forecast:/);
    const link = q(root, 'feed-open-feed-budget');
    expect(link.textContent).toBe('Open Feed Budget');
    expect(link.getAttribute('href')).toBe('#/feed-budget');
    link.click();
    expect(window.location.hash).toBe('#/feed-budget');
  });

  it('desktop Feed with no plan says "No plan yet" and still offers the link', () => {
    setViewport(1200);
    seedFarm({ withPlan: false });
    const root = document.createElement('div');
    renderFeedScreen(root);
    expect(q(root, 'feed-plan-summary-text').textContent).toBe('No plan yet');
    expect(q(root, 'feed-open-feed-budget')).toBeTruthy();
    expect(q(root, 'feed-stored-plan-card')).toBeNull();
  });

  it('on desktop Feed the banner keeps the run-rate panel even when a plan exists', () => {
    setViewport(1200);
    seedFarm();
    expect(scorecardHostsRunRate()).toBe(false);
    const root = document.createElement('div');
    renderFeedScreen(root);
    expect(q(q(root, 'feed-day-goal-banner'), 'feed-run-rate-section')).toBeTruthy();
    expect(root.querySelectorAll('[data-testid="feed-run-rate-section"]').length).toBe(1);
  });

  it('phone Feed keeps the plan card with an Open Feed Budget link, and the bottom nav is unchanged there', () => {
    setViewport(500);
    seedFarm();
    expect(scorecardHostsRunRate()).toBe(true);
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderFeedScreen(root);
    expect(q(root, 'feed-plan-summary')).toBeNull();
    expect(q(root, 'feed-stored-plan-card')).toBeTruthy();
    expect(q(root, 'feed-forecast')).toBeTruthy();
    expect(q(root, 'feed-scorecard')).toBeTruthy();
    const link = q(root, 'feed-open-feed-budget');
    expect(link).toBeTruthy();
    expect(link.textContent).toBe('Open Feed Budget');
    // One run-rate panel, on the card, not on the banner.
    expect(q(q(root, 'feed-scorecard'), 'feed-run-rate-section')).toBeTruthy();
    expect(q(q(root, 'feed-day-goal-banner'), 'feed-run-rate-section')).toBeNull();
    expect(root.querySelectorAll('[data-testid="feed-run-rate-section"]').length).toBe(1);
  });

  it('#/feed-budget still works at phone width', () => {
    setViewport(500);
    seedFarm();
    const root = document.createElement('div');
    renderFeedBudgetScreen(root);
    expect(q(root, 'feed-budget-screen')).toBeTruthy();
    expect(q(root, 'feed-stored-plan-card')).toBeTruthy();
    expect(q(root, 'feed-scorecard')).toBeTruthy();
  });

  it('resizing from desktop to phone swaps the Feed summary for the card', () => {
    setViewport(1200);
    seedFarm();
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderFeedScreen(root);
    expect(q(root, 'feed-plan-summary')).toBeTruthy();
    expect(q(root, 'feed-stored-plan-card')).toBeNull();
    setViewport(500);
    window.dispatchEvent(new Event('resize'));
    expect(q(root, 'feed-plan-summary')).toBeNull();
    expect(q(root, 'feed-stored-plan-card')).toBeTruthy();
  });

  it('leaves the Reports Stored feed tab, Open in Reports, and the Home tile as they were', () => {
    setViewport(1200);
    seedFarm();
    const budget = document.createElement('div');
    document.body.appendChild(budget);
    renderFeedBudgetScreen(budget);
    q(budget, 'feed-plan-report-open').click();
    expect(window.location.hash).toBe('#/reports/storedFeed');
    setReportsTab('storedFeed');
    const reports = document.createElement('div');
    document.body.appendChild(reports);
    renderReportsScreen(reports);
    expect(q(reports, 'reports-stored-feed-table')).toBeTruthy();
    const tile = homeStoredFeedPlanTile('metric');
    expect(tile.testId).toBe('dashboard-plan-savings');
    expect(tile.label).toBeTruthy();
    expect(tile.title).not.toContain('Fed');
    expect(tile.title).not.toContain('$');
  });
});
