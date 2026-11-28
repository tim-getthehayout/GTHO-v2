/**
 * @file #507 — Feed Budget page (`#/feed-budget`) and the Feed screen's
 * desktop summary / "Open Feed Budget" link (LOCKED MN1, t1767s6975).
 * The stored-feed plan card is moved here, not forked: one renderer,
 * `renderStoredFeedPlanCard`.
 */
import { el } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { navigate } from '../../ui/router.js';
import { subscribe } from '../../data/store.js';
import { resolvePlanFarmId } from '../../utils/farm-scope.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { formatMeasure } from '../../utils/units.js';
import { isDesktopLayout } from '../../utils/layout.js';
import { isStoredFeedPlanReleased } from '../../data/schema-release.js';
import {
  computeFarmPlanSummary, renderStoredFeedPlanCard, refreshStoredFeedPlanCard,
  closeStoredFeedPlanSheet, storedFeedPlanNoFarmText,
} from './stored-feed-plan-card.js';

/** Unsubscribe functions for the Feed Budget screen. */
let unsubs = [];

export function renderOpenFeedBudgetLink() {
  return el('a', {
    href: '#/feed-budget',
    className: 'btn btn-outline btn-sm',
    'data-testid': 'feed-open-feed-budget',
    onClick: (e) => { e.preventDefault(); navigate('#/feed-budget'); },
  }, [t('feed.openFeedBudget')]);
}

/** One-line forecast status (or "No plan yet") plus the Open Feed Budget link. */
export function renderFeedPlanSummary() {
  const wrap = el('div', { className: 'card feed-plan-summary', 'data-testid': 'feed-plan-summary' });
  wrap.appendChild(el('span', { 'data-testid': 'feed-plan-summary-text' }, [summaryText()]));
  wrap.appendChild(renderOpenFeedBudgetLink());
  return wrap;
}

function summaryText() {
  if (!isStoredFeedPlanReleased()) return t('feed.budgetNoPlan');
  const farmId = resolvePlanFarmId();
  // #511 Gap 1: multi-farm All farms says what the card says, never "No plan yet".
  if (!farmId) return storedFeedPlanNoFarmText();
  const data = computeFarmPlanSummary(farmId);
  const f = data?.forecast;
  if (!data?.plan || !f || f.status === 'no_plan') return t('feed.budgetNoPlan');
  if (f.status === 'period_over') return t('feed.budgetPeriodOver');
  if (f.status === 'hidden') return t('feed.forecastHidden');
  const amount = formatMeasure(Math.abs(f.forecastKg), 'weight', { unitSystem: getUnitSystem() });
  return t(f.forecastKg >= 0 ? 'feed.forecastSurplus' : 'feed.forecastDeficit', { amount });
}

/**
 * What the Feed screen shows in the plan slot: the desktop summary, or the
 * full card (phone) with an "Open Feed Budget" link above it.
 */
export function renderFeedPlanSection() {
  const section = el('div', { 'data-testid': 'feed-plan-section' });
  if (isDesktopLayout()) {
    section.appendChild(renderFeedPlanSummary());
    return section;
  }
  const linkRow = el('div', { className: 'feed-plan-open-row' }, [renderOpenFeedBudgetLink()]);
  section.appendChild(linkRow);
  const card = renderStoredFeedPlanCard();
  if (card) section.appendChild(card);
  return section;
}

export function refreshFeedPlanSection(container) {
  const old = container.querySelector('[data-testid="feed-plan-section"]');
  if (!old) return;
  old.replaceWith(renderFeedPlanSection());
}

/** Feed Budget page: the heading and the whole stored-feed plan card. */
export function renderFeedBudgetScreen(container) {
  unsubs.forEach(fn => fn());
  unsubs = [];
  closeStoredFeedPlanSheet();

  const screen = el('div', { 'data-testid': 'feed-budget-screen' }, [
    el('h1', { className: 'screen-heading' }, [t('nav.feedBudget')]),
  ]);
  const card = renderStoredFeedPlanCard();
  if (card) screen.appendChild(card);
  container.appendChild(screen);

  const refresh = () => refreshStoredFeedPlanCard(container);
  for (const key of [
    'storedFeedPlans', 'storedFeedPlanRows', 'farmSettings', 'animals', 'animalWeightRecords',
    'animalClasses', 'events', 'eventFeedChecks', 'eventFeedCheckItems', 'eventGroupWindows',
    'animalGroupMemberships', 'eventFeedEntries', 'eventPaddockWindows', 'batches', 'feedTypes', 'locations',
    'batchAdjustments', 'batchLocationBalances',
    'historicalFeedings', 'historicalAnimalBasis',
    // #511: the active farm lives in userPreferences (a pick on another device syncs in); farms: a farm added, archived or synced in.
    'userPreferences', 'farms',
  ]) {
    unsubs.push(subscribe(key, refresh));
  }
}
