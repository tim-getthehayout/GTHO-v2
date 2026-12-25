/* global __BUILD_STAMP__ */
/** @file App header — operation name, farm picker, sync, build stamp, user menu — GH-5 §17.2 */

import { el, clear } from './dom.js';
import { t } from '../i18n/i18n.js';
import { navigate } from './router.js';
import { setFieldMode, getFieldMode } from '../utils/preferences.js';
import { getAll, add, subscribe, getSyncAdapter, getActiveFarmId, setActiveFarm, getOperation, isCurrentUserDev } from '../data/store.js';
import { renderDevModeBadge } from '../features/dev-mode/index.js';
import { getOpenTodoCount } from '../features/todos/index.js';
import { getUser, logout } from '../features/auth/session.js';
import { Sheet, ensureSheetDOM } from './sheet.js';
import * as SubmissionEntity from '../entities/submission.js';
import { getFeedbackBadgeCount } from '../features/feedback/index.js';
import { getLastPulledAt } from '../data/pull-remote.js';
import {
  getSyncHealthSafe, renderSyncIcon, updateSyncIcon, downloadFailedWrites, presentSyncState,
  runSyncRecovery, formatSyncClock,
} from './sync-indicator.js';
import { isFirstLoadGateActive } from '../features/auth/first-load-state.js';
import { buildStampLabel, buildStampShortLabel } from './build-stamp.js';
import { openWhatsNew } from '../pwa/whats-new.js';
import { MAP_VIEW_HASH, isMapViewHash } from '../features/events/calendar-state.js';
import { isDairyVisibleNow } from '../features/milk/visibility.js';
import { rerenderApp } from '../utils/farm-scope.js';
import { createSetupMenuItem } from '../features/onboarding/client/setup-menu-item.js';
import { getThemeChoice, setThemeChoice, subscribeTheme } from '../utils/theme.js';

/** Unsubscribe functions */
let unsubs = [];

/**
 * Render the app header + mobile bottom nav into the given container.
 * @param {HTMLElement} container
 */
export function renderHeader(container) {
  unsubs.forEach(fn => fn());
  unsubs = [];

  const operations = getAll('operations');
  const opName = operations.length ? operations[0].name : t('app.name');

  const farms = getAll('farms');
  const activeFarmId = getActiveFarmId();
  const activeFarm = activeFarmId ? farms.find(f => f.id === activeFarmId) : null;
  // #511 Sf1: a single-farm operation has no "All farms" choice; the label is the farm name.
  const liveFarms = farms.filter(f => !f.archived);
  const isMultiFarm = liveFarms.length > 1;
  const farmLabel = activeFarm ? activeFarm.name
    : (liveFarms.length === 1 ? liveFarms[0].name : t('header.allFarms'));

  const todoCount = getOpenTodoCount();

  // OI-0325: the Guided setup item (sidebar first row, phone first sub-row button). Always in the DOM,
  // shown or hidden by the setup chat host's store (R1), never re-created by a route change.
  const setupSide = createSetupMenuItem('sidebar');
  const setupPhone = createSetupMenuItem('phone');
  unsubs.push(setupSide.destroy, setupPhone.destroy);

  // --- Desktop sidebar (v1 parity — SP-5) ---
  const currentHash = window.location.hash || '#/';
  const sidebar = el('aside', { className: 'dsk-sidebar', 'data-testid': 'dsk-sidebar' }, [
    // Logo block
    el('div', { className: 'dsk-logo' }, [
      el('div', { className: 'dsk-logo-icon' }, [
        el('span', { style: { fontSize: '16px', lineHeight: '1' } }, ['\uD83C\uDF3F']),
      ]),
      el('div', {}, [
        el('div', { className: 'dsk-logo-text' }, ['Get The Hay Out']),
        el('div', { className: 'dsk-logo-sub' }, [opName]),
      ]),
    ]),
    // Nav items
    el('nav', { className: 'dsk-nav', 'data-testid': 'dsk-nav' }, [
      setupSide.button,
      setupSide.divider,
      sidebarNavItem('#/', 'Dashboard', currentHash, 'nav-dashboard'),
      sidebarNavItem('#/animals', 'Animals', currentHash, 'nav-animals'),
      sidebarNavItem('#/events', 'Locations & Rotation', currentHash, 'nav-events'),
      sidebarNavItem(MAP_VIEW_HASH, 'Map', currentHash, 'nav-map'), // OI-0263
      sidebarNavItem('#/feed', 'Feed', currentHash, 'nav-feed'),
      sidebarNavItem('#/feed-budget', 'Feed Budget', currentHash, 'nav-feed-budget'),
      milkNavItem(currentHash), // #449: shown only when dairy is visible
      sidebarNavItemBadge('#/todos', 'Tasks', todoCount, currentHash, 'nav-todos'),
      sidebarNavItem('#/reports', 'Reports', currentHash, 'nav-reports'),
      sidebarNavItem('#/settings', 'Settings', currentHash, 'nav-settings'),
      sidebarNavItemBadge('#/feedback', '\uD83D\uDCAC Feedback', getFeedbackBadgeCount(), currentHash, 'nav-feedback'),
    ]),
    // Sync status strip
    renderSyncStrip(),
  ]);

  // Old nav (still used for mobile via CSS)
  const nav = el('nav', { className: 'header-nav', 'data-testid': 'header-nav' }, [
    navLink('#/', t('nav.dashboard'), 'nav-dashboard'),
    navLink('#/events', t('nav.events'), 'nav-events'),
    navLink(MAP_VIEW_HASH, 'Map', 'nav-map'), // OI-0263
    navLink('#/animals', t('nav.animals'), 'nav-animals'),
    navLink('#/feed', t('nav.feed'), 'nav-feed'),
    navLink('#/feed-budget', t('nav.feedBudget'), 'nav-feed-budget'),
    navLinkWithBadge('#/todos', t('nav.todos'), todoCount, 'nav-todos'),
    navLink('#/reports', t('nav.reports'), 'nav-reports'),
    navLink('#/settings', t('nav.settings'), 'nav-settings'),
  ]);

  // --- Build stamp (same label as the login overlay) ---
  const buildVersion = buildStampLabel();

  // --- User initials ---
  const user = getUser();
  const email = user?.email || '';
  const initials = email ? email.slice(0, 2).toUpperCase() : '?';

  const header = el('header', { className: 'app-header', 'data-testid': 'app-header' }, [
    el('div', { className: 'header-bar' }, [
      // Left cluster: farm picker only (SP-5 — app name moved to sidebar)
      el('div', { className: 'header-left' }, [
        isMultiFarm
          ? el('button', {
              className: `header-farm-picker ${!activeFarm ? 'header-farm-all' : ''}`,
              'data-testid': 'header-farm-picker',
              onClick: () => openFarmPicker(farms),
            }, [farmLabel, ' \u25BE'])
          : el('div', { className: 'header-farm-label', 'data-testid': 'header-farm-label' }, [farmLabel]),
      ]),
      // Right cluster: dev chip → sync → What's new → build stamp → field mode → theme → user menu.
      // OI-0146 Doorway B: gated [DEV] chip placed immediately left of the
      // sync indicator. Reuses renderDevModeBadge() so the styling never drifts
      // from the Dev Mode page header. 32×32 hit-area button wraps the chip
      // (chip itself is small; the button gives the tap target).
      // OI-0153: parent carries a stable anchor testid so updateDevChip() can
      // insert the chip when one wasn't there before (i.e. is_dev flipped from
      // false → true while the header was already mounted).
      el('div', { className: 'header-right', 'data-testid': 'header-dev-chip-anchor' }, [
        renderDevChip(),
        renderSyncIndicator(),
        el('button', {
          type: 'button',
          className: 'header-whats-new',
          'data-testid': 'header-whats-new',
          onClick: (e) => openWhatsNew({ trigger: e.currentTarget }),
        }, [t('whatsNew.button')]),
        el('button', {
          type: 'button',
          className: 'header-build-stamp header-build-stamp-btn',
          'data-testid': 'header-build-stamp',
          'aria-label': t('header.versionStampLabel', { stamp: buildVersion }),
          'aria-haspopup': 'dialog',
          onClick: () => openVersionSheet(),
        }, [
          el('span', { className: 'header-build-stamp-full' }, [buildVersion]),
          el('span', { className: 'header-build-stamp-short', 'aria-hidden': 'true' }, [buildStampShortLabel(buildVersion)]),
        ]),
        renderFieldModePill(),
        renderThemeButton(),
        el('button', {
          className: 'header-user-btn',
          'data-testid': 'header-user-menu',
          onClick: (e) => toggleUserMenu(e, email),
        }, [initials]),
      ].filter(Boolean)),
    ]),
    // SP-6: Feedback & Help sub-row
    el('div', {
      className: 'header-sub-row',
      style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', padding: '0 12px 4px', borderBottom: '1px solid var(--border)', background: 'var(--bg)' },
    }, [
      setupPhone.button,
      el('button', {
        className: 'btn btn-outline btn-xs',
        style: { fontSize: '11px', fontWeight: '500', padding: '3px 10px' },
        'data-testid': 'header-feedback-btn',
        onClick: () => openFeedbackSheet('feedback', operations[0]?.id),
      }, ['\uD83D\uDCAC Feedback']),
      el('button', {
        className: 'btn btn-outline btn-xs',
        style: { fontSize: '11px', fontWeight: '500', padding: '3px 10px' },
        'data-testid': 'header-help-btn',
        onClick: () => openFeedbackSheet('support', operations[0]?.id),
      }, ['\uD83C\uDD98 Get Help']),
      renderAssistantControl(operations[0]?.id),
    ].filter(Boolean)),
    nav,
    el('div', {
      className: 'sync-live-region',
      'data-testid': 'header-sync-live',
      role: 'status',
      'aria-live': 'polite',
    }),
  ]);

  container.appendChild(sidebar);
  container.appendChild(header);

  // --- Mobile bottom nav ---
  const bottomNav = renderBottomNav(todoCount);
  container.appendChild(bottomNav);

  // Update badge on todo changes
  unsubs.push(subscribe('todos', () => updateBadges()));
  // Theme choice changes (menu, another tab): update the button in place.
  unsubs.push(subscribeTheme(({ choice }) => updateThemeControl(header, choice)));
  // OI-0153: stable update-only callback. Replaces the prior
  // `clear(container); renderHeader(container)` pattern that wiped the
  // <main> content area built by initRouter() (because container = app),
  // leaving every route blank after the boot pull's notify settled.
  // updateDevChip mutates only the chip in place; the rest of the header,
  // including the live <main> sibling under app, stays untouched.
  unsubs.push(subscribe('operationMembers', () => updateDevChip(container)));
  // #511 Sf1: keep a single-farm label on the farm name when farms / prefs sync in after mount.
  const updateFarmLabel = () => {
    const node = header.querySelector('[data-testid="header-farm-label"]');
    if (!node) return;
    const live = getAll('farms').filter(f => !f.archived);
    const id = getActiveFarmId();
    const farm = (id && getAll('farms').find(f => f.id === id)) || (live.length === 1 ? live[0] : null);
    node.textContent = farm ? farm.name : t('header.allFarms');
  };
  for (const type of ['farms', 'userPreferences']) unsubs.push(subscribe(type, updateFarmLabel));
  // #449: the Milk item follows dairy visibility (settings, animals, active farm).
  for (const type of ['farmSettings', 'animals', 'animalClasses', 'userPreferences', 'farms']) {
    unsubs.push(subscribe(type, () => updateMilkNavItem(sidebar)));
  }

  // Update field mode pill on route changes
  const pillContainer = header.querySelector('[data-testid="header-field-mode-toggle"]')?.parentElement;
  const updatePill = () => {
    const oldPill = header.querySelector('[data-testid="header-field-mode-toggle"]');
    if (oldPill && pillContainer) {
      const newPill = renderFieldModePill();
      oldPill.replaceWith(newPill);
    }
  };
  window.addEventListener('hashchange', updatePill);
  unsubs.push(() => window.removeEventListener('hashchange', updatePill));

  // OI-0154: keep the sidebar + bottom-nav active state in sync with the
  // current hash. Pre-OI-0153 the active class refreshed indirectly via the
  // destructive operationMembers rebuild; OI-0153 made that surgical, so the
  // active state now needs its own update path. Mirror the field-mode-pill
  // pattern above — single hashchange listener, narrow update scope.
  const updateActiveItems = () => {
    updateActiveSidebarItem(container);
    updateActiveBottomNavItem(container);
  };
  window.addEventListener('hashchange', updateActiveItems);
  unsubs.push(() => window.removeEventListener('hashchange', updateActiveItems));
  // Run once at mount so the initial paint matches the current hash even if
  // the build path computed it from a stale `currentHash` snapshot.
  updateActiveItems();
}

// ---------------------------------------------------------------------------
// Farm picker
// ---------------------------------------------------------------------------

function openFarmPicker(farms) {
  // Remove existing picker if open; one popover at a time.
  closeFarmPicker();
  closeUserMenu();
  closeThemeMenu();

  const activeFarmId = getActiveFarmId();

  const overlay = el('div', { className: 'farm-picker-overlay', 'data-testid': 'farm-picker-overlay', onClick: closeFarmPicker });
  const menu = el('div', { className: 'farm-picker-menu', 'data-testid': 'farm-picker-menu' }, [
    el('div', { className: 'farm-picker-title' }, [t('header.switchFarm')]),
    // "All farms" option
    el('button', {
      className: `farm-picker-row ${!activeFarmId ? 'farm-picker-active' : ''}`,
      'data-testid': 'farm-picker-all',
      onClick: () => { setActiveFarm(null); closeFarmPicker(); rerenderApp(); },
    }, [
      t('header.allFarms'),
      !activeFarmId ? ' \u2713' : '',
    ]),
    // Individual farms
    ...farms.sort((a, b) => (a.name || '').localeCompare(b.name || '')).map(farm =>
      el('button', {
        className: `farm-picker-row ${farm.id === activeFarmId ? 'farm-picker-active' : ''}`,
        'data-testid': `farm-picker-${farm.id}`,
        onClick: () => { setActiveFarm(farm.id); closeFarmPicker(); rerenderApp(); },
      }, [
        farm.name,
        farm.id === activeFarmId ? ' \u2713' : '',
      ])
    ),
  ]);

  document.body.appendChild(overlay);
  document.body.appendChild(menu);
}

function closeFarmPicker() {
  document.querySelector('.farm-picker-overlay')?.remove();
  document.querySelector('.farm-picker-menu')?.remove();
}


// ---------------------------------------------------------------------------
// User menu popover
// ---------------------------------------------------------------------------

function toggleUserMenu(e, email) {
  const existing = document.querySelector('.user-menu-popover');
  if (existing) { existing.remove(); document.querySelector('.user-menu-backdrop')?.remove(); return; }
  // One popover at a time.
  closeFarmPicker();
  closeThemeMenu();

  const btn = e.currentTarget;
  const rect = btn.getBoundingClientRect();

  const backdrop = el('div', { className: 'user-menu-backdrop', onClick: closeUserMenu });

  const adapter = getSyncAdapter();
  let hasUnsyncedWrites = false;
  try { hasUnsyncedWrites = adapter && adapter.getQueueLength && adapter.getQueueLength() > 0; } catch { /* adapter missing or threw: show as no unsynced writes */ }

  const popover = el('div', {
    className: 'user-menu-popover',
    'data-testid': 'user-menu-popover',
    style: { top: `${rect.bottom + 4}px`, right: `${window.innerWidth - rect.right}px` },
  }, [
    el('div', { className: 'user-menu-email' }, [email || '—']),
    el('div', { className: 'user-menu-divider' }),
    el('button', {
      className: 'user-menu-row user-menu-logout',
      'data-testid': 'user-menu-logout',
      onClick: () => {
        if (hasUnsyncedWrites) {
          if (!window.confirm(t('header.logoutConfirm'))) return;
        }
        setFieldMode(false);
        closeUserMenu();
        logout();
      },
    }, [t('auth.logout')]),
  ]);

  document.body.appendChild(backdrop);
  document.body.appendChild(popover);
}

function closeUserMenu() {
  document.querySelector('.user-menu-popover')?.remove();
  document.querySelector('.user-menu-backdrop')?.remove();
}

// ---------------------------------------------------------------------------
// Theme control (Light / Dark / Match device). Self-contained: the button, its
// icon and the three-row menu live here. A one-tap cycling control would only
// swap toggleThemeMenu() for setThemeChoice(next) in renderThemeButton().
// ---------------------------------------------------------------------------

const THEME_OPTIONS = [
  { choice: 'light', labelKey: 'header.themeLight' },
  { choice: 'dark', labelKey: 'header.themeDark' },
  { choice: 'system', labelKey: 'header.themeSystem' },
];
const SVG_NS = 'http://www.w3.org/2000/svg';
/** The button that opened the theme menu (focus returns here on close). */
let themeMenuButton = null;

function themeLabel(choice) {
  return t((THEME_OPTIONS.find(o => o.choice === choice) || THEME_OPTIONS[2]).labelKey);
}

function svgNode(tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/** Inline SVG for a choice (currentColor): sun = Light, moon = Dark, half-filled circle = Match device. */
export function themeIcon(choice) {
  const root = svgNode('svg', {
    width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'aria-hidden': 'true', focusable: 'false', 'data-theme-icon': choice,
  });
  if (choice === 'light') {
    root.appendChild(svgNode('circle', { cx: 8, cy: 8, r: 3 }));
    const rays = [[8, 1, 8, 2.5], [8, 13.5, 8, 15], [1, 8, 2.5, 8], [13.5, 8, 15, 8],
      [3.05, 3.05, 4.1, 4.1], [11.9, 11.9, 12.95, 12.95], [3.05, 12.95, 4.1, 11.9], [11.9, 4.1, 12.95, 3.05]];
    for (const [x1, y1, x2, y2] of rays) root.appendChild(svgNode('line', { x1, y1, x2, y2 }));
  } else if (choice === 'dark') {
    root.appendChild(svgNode('path', { d: 'M13.5 9.5A5.5 5.5 0 1 1 6.5 2.5a4.5 4.5 0 0 0 7 7z' }));
  } else {
    root.appendChild(svgNode('circle', { cx: 8, cy: 8, r: 6 }));
    root.appendChild(svgNode('path', { d: 'M8 2a6 6 0 0 1 0 12z', fill: 'currentColor', stroke: 'none' }));
  }
  return root;
}

function renderThemeButton() {
  const choice = getThemeChoice();
  return el('button', {
    type: 'button',
    className: 'header-theme-btn',
    'data-testid': 'header-theme-btn',
    'data-theme-choice': choice,
    'aria-label': t('header.themeButtonLabel', { choice: themeLabel(choice) }),
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    onClick: (e) => toggleThemeMenu(e.currentTarget),
  }, [el('span', { className: 'header-theme-btn__face' }, [themeIcon(choice)])]);
}

/** Update the button and any open menu in place (never rebuild the header: OI-0153). */
function updateThemeControl(root, choice) {
  const btn = root.querySelector('[data-testid="header-theme-btn"]');
  if (btn) {
    btn.setAttribute('data-theme-choice', choice);
    btn.setAttribute('aria-label', t('header.themeButtonLabel', { choice: themeLabel(choice) }));
    btn.querySelector('.header-theme-btn__face')?.replaceChildren(themeIcon(choice));
  }
  const menu = document.querySelector('.theme-menu');
  if (!menu) return;
  for (const row of menu.querySelectorAll('[role="menuitemradio"]')) {
    const on = row.dataset.choice === choice;
    row.setAttribute('aria-checked', String(on));
    row.classList.toggle('theme-menu-row--on', on);
    const check = row.querySelector('.theme-menu-check');
    if (check) check.textContent = on ? '\u2713' : '';
  }
}

function toggleThemeMenu(btn) {
  if (document.querySelector('.theme-menu')) { closeThemeMenu({ focusButton: true }); return; }
  openThemeMenu(btn);
}

function openThemeMenu(btn) {
  // One popover at a time: the user menu, the farm picker and this menu.
  closeUserMenu();
  closeFarmPicker();
  closeThemeMenu();
  themeMenuButton = btn;
  const current = getThemeChoice();
  const rect = btn.getBoundingClientRect();
  const backdrop = el('div', {
    className: 'theme-menu-backdrop',
    'data-testid': 'theme-menu-backdrop',
    onClick: () => closeThemeMenu({ focusButton: true }),
  });
  const rows = THEME_OPTIONS.map(({ choice }) => {
    const on = choice === current;
    return el('button', {
      type: 'button',
      role: 'menuitemradio',
      className: 'theme-menu-row' + (on ? ' theme-menu-row--on' : ''),
      'data-testid': 'theme-option-' + choice,
      'data-choice': choice,
      'aria-checked': String(on),
      tabindex: '-1',
      onClick: () => {
        setThemeChoice(choice);
        closeThemeMenu({ focusButton: true });
      },
    }, [
      el('span', { className: 'theme-menu-icon' }, [themeIcon(choice)]),
      el('span', { className: 'theme-menu-label' }, [themeLabel(choice)]),
      el('span', { className: 'theme-menu-check', 'aria-hidden': 'true' }, [on ? '\u2713' : '']),
    ]);
  });
  const menu = el('div', {
    className: 'theme-menu',
    role: 'menu',
    'aria-labelledby': 'theme-menu-title',
    'data-testid': 'theme-menu',
    style: { top: (rect.bottom + 4) + 'px', right: Math.max(8, window.innerWidth - rect.right) + 'px' },
    onKeydown: onThemeMenuKeydown,
  }, [
    el('div', { className: 'theme-menu-title', id: 'theme-menu-title' }, [t('header.themeMenuTitle')]),
    ...rows,
  ]);
  document.body.appendChild(backdrop);
  document.body.appendChild(menu);
  btn.setAttribute('aria-expanded', 'true');
  (rows.find(r => r.getAttribute('aria-checked') === 'true') || rows[0]).focus();
}

function onThemeMenuKeydown(e) {
  const rows = [...e.currentTarget.querySelectorAll('[role="menuitemradio"]')];
  const i = rows.indexOf(document.activeElement);
  const move = (to) => { e.preventDefault(); rows[(to + rows.length) % rows.length].focus(); };
  if (e.key === 'ArrowDown') move(i < 0 ? 0 : i + 1);
  else if (e.key === 'ArrowUp') move(i < 0 ? rows.length - 1 : i - 1);
  else if (e.key === 'Home') move(0);
  else if (e.key === 'End') move(rows.length - 1);
  else if (e.key === 'Escape') { e.preventDefault(); closeThemeMenu({ focusButton: true }); }
  // Tab closes with no focus trap: focus goes back to the button and the Tab carries on from there.
  else if (e.key === 'Tab') closeThemeMenu({ focusButton: true });
}

function closeThemeMenu({ focusButton = false } = {}) {
  const wasOpen = !!document.querySelector('.theme-menu');
  document.querySelector('.theme-menu')?.remove();
  document.querySelector('.theme-menu-backdrop')?.remove();
  const btn = themeMenuButton;
  themeMenuButton = null;
  if (!btn) return;
  btn.setAttribute('aria-expanded', 'false');
  if (focusButton && wasOpen && btn.isConnected) btn.focus();
}

// ---------------------------------------------------------------------------
// Sync indicator
// ---------------------------------------------------------------------------

/** Header sync indicator state (exported for tests). */
export function getSyncState() {
  // OI-0184: consume the combined health snapshot rather than `getStatus()`
  // alone — a non-empty DLQ forces `sync-failed` regardless of the transient
  // status flag, so a single later success cannot repaint the ok icon over a
  // real backlog.
  return presentSyncState(getSyncHealthSafe(getSyncAdapter()), {
    lastPulledAt: getLastPulledAt(),
    firstLoadActive: isFirstLoadGateActive(),
  });
}

function headerSyncLive() {
  let region = document.querySelector('[data-testid="header-sync-live"]');
  if (!region) {
    region = el('div', {
      className: 'sync-live-region',
      'data-testid': 'header-sync-live',
      role: 'status',
      'aria-live': 'polite',
    });
    (document.querySelector('[data-testid="app-header"]') || document.body).appendChild(region);
  }
  return region;
}

/** Announce sync progress and outcomes. A tap must never stay silent. */
function announceHeaderSync(message) {
  const region = headerSyncLive();
  region.textContent = '';
  region.textContent = message == null ? '' : String(message);
}

function syncFailedBadge(btn, count) {
  let badge = btn.querySelector('[data-testid="header-sync-failed-count"]');
  if (count > 0) {
    if (!badge) {
      badge = el('span', {
        className: 'sync-count-badge',
        'data-testid': 'header-sync-failed-count',
        'aria-hidden': 'true',
      });
      btn.appendChild(badge);
    }
    badge.textContent = String(count);
  } else if (badge) {
    badge.remove();
  }
}

/**
 * OI-0146 Doorway B — header [DEV] chip element. Returns null for non-dev
 * members so `header-right`'s `.filter(Boolean)` cleanly drops it. Reuses
 * `renderDevModeBadge()` from `src/features/dev-mode/index.js` for the visual
 * — single source of truth for the amber chip styling. Wraps in a button
 * with adequate padding so the tap target is at least 32×32 px even though
 * the visual chip is smaller.
 *
 * OI-0153: extracted to a standalone helper so `updateDevChip()` can build
 * a fresh chip element on each `operationMembers` notify and swap it in
 * place — no full header rebuild required.
 */
function renderDevChip() {
  const opId = getOperation()?.id;
  if (!isCurrentUserDev(opId)) return null;
  const chip = renderDevModeBadge();
  // The badge ships with marginLeft: 8px; clear it so the button hit-area
  // controls spacing inside the header-right cluster.
  chip.style.marginLeft = '0';
  return el('button', {
    className: 'header-dev-mode-chip',
    'data-testid': 'header-dev-mode-chip',
    'aria-label': 'Open Dev Mode',
    style: {
      minWidth: '32px',
      minHeight: '32px',
      padding: '4px 8px',
      border: 'none',
      background: 'transparent',
      cursor: 'pointer',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
    },
    onClick: () => navigate('#/dev'),
  }, [chip]);
}

/**
 * OI-0153: stable update-only callback for the `operationMembers` subscription.
 * Mutates only the [DEV] chip in place — chip → chip, chip → null, null →
 * chip — leaving the rest of the header (and the <main> sibling under
 * `container`) untouched. Replaces the prior recursive
 * `clear(container); renderHeader(container)` pattern that wiped <main> and
 * left every route's content blank after the boot pull's notify settled.
 *
 * @param {HTMLElement} container - the same container passed to renderHeader
 *   (typically `#app`). The chip lives inside the header-right cluster
 *   anchored at `[data-testid="header-dev-chip-anchor"]`.
 */
function updateDevChip(container) {
  const existing = container.querySelector('[data-testid="header-dev-mode-chip"]');
  const next = renderDevChip();
  if (existing && next) {
    existing.replaceWith(next);
  } else if (existing && !next) {
    existing.remove();
  } else if (!existing && next) {
    const anchor = container.querySelector('[data-testid="header-dev-chip-anchor"]');
    // Insert at the start of the cluster so the chip stays leftmost
    // (left of the sync indicator), matching the build-path order.
    if (anchor) anchor.insertBefore(next, anchor.firstChild);
  }
  // null + null → no-op; non-dev member, chip never existed.
}

/**
 * Whether a nav item's href is active for the current location hash.
 * Exact match always wins. Non-root hrefs also match a hash that continues
 * with '/' or '?' (sub-routes / query), so `#/feed` does not light up on
 * `#/feedback`. Root `#/` matches only exactly.
 *
 * @param {string} hash
 * @param {string} href
 * @returns {boolean}
 */
function navHrefIsActive(hash, href) {
  // OI-0263: Map lives inside Locations & Rotation — only one of the two is active.
  if (isMapViewHash(href)) return isMapViewHash(hash);
  if (href === '#/events' && isMapViewHash(hash)) return false;
  if (hash === href) return true;
  if (href === '#/') return false;
  return hash.startsWith(href + '/') || hash.startsWith(href + '?');
}

/**
 * OI-0154: toggle the `active` class on the sidebar nav-item whose `data-href`
 * matches the current hash. Mirrors the build-time logic in `sidebarNavItem`
 * via `navHrefIsActive` so navigation, browser back/forward, and direct hash
 * typing all keep the sidebar in sync without rebuilding the chrome.
 *
 * @param {HTMLElement} container
 */
function updateActiveSidebarItem(container) {
  const hash = window.location.hash || '#/';
  const items = container.querySelectorAll('.dsk-nav-item[data-href]');
  for (const item of items) {
    const itemHash = item.getAttribute('data-href') || '';
    item.classList.toggle('active', navHrefIsActive(hash, itemHash));
  }
}

/**
 * OI-0154: bottom-nav counterpart. Same logic, scoped to `.bnav-item`. The
 * bottom-nav today has no `.active` CSS rule (per `src/styles/main.css`) so
 * the toggle is a no-op visually until a future cosmetic OI adds one — but
 * the DOM contract is in place and the test asserts it.
 *
 * @param {HTMLElement} container
 */
function updateActiveBottomNavItem(container) {
  const hash = window.location.hash || '#/';
  const items = container.querySelectorAll('.bnav-item[data-href]');
  for (const item of items) {
    const itemHash = item.getAttribute('data-href') || '';
    item.classList.toggle('active', navHrefIsActive(hash, itemHash));
  }
  // Reports hub Phase 0: the More item owns the Reports and Settings routes.
  const more = container.querySelector('[data-testid="bnav-more"]');
  if (more) more.classList.toggle('active', moreOwnsHash(hash));
  updateMoreSheetActive(hash);
}

function renderSyncIndicator() {
  const state = getSyncState();
  const health = getSyncHealthSafe(getSyncAdapter());
  const children = [renderSyncIcon(state.dotClass)];
  if (health.deadLetterCount > 0) {
    children.push(el('span', {
      className: 'sync-count-badge',
      'data-testid': 'header-sync-failed-count',
      'aria-hidden': 'true',
    }, [String(health.deadLetterCount)]));
  }

  return el('button', {
    type: 'button',
    className: 'header-sync-btn',
    'data-testid': 'header-sync-status',
    'aria-label': state.label,
    title: state.label,
    'data-sync-state': state.dotClass,
    'aria-haspopup': 'dialog',
    onClick: (e) => openSyncStatusSheet(e.currentTarget),
  }, children);
}

/** Refresh the header sync button and the desktop sync strip after first-load gate state changes. */
export function refreshSyncIndicator() {
  const state = getSyncState();
  const health = getSyncHealthSafe(getSyncAdapter());
  const btn = document.querySelector('[data-testid="header-sync-status"]');
  if (btn) {
    btn.title = state.label;
    btn.setAttribute('aria-label', state.label);
    btn.setAttribute('data-sync-state', state.dotClass);
    updateSyncIcon(btn, state.dotClass);
    syncFailedBadge(btn, health.deadLetterCount);
  }
  const strip = document.querySelector('[data-testid="dsk-sync-strip"]');
  if (strip) {
    strip.setAttribute('data-sync-state', state.dotClass);
    updateSyncIcon(strip, state.dotClass);
    const label = strip.querySelector('.sync-label');
    if (label) label.textContent = state.label;
  }
}

// ---------------------------------------------------------------------------
// Nav helpers
// ---------------------------------------------------------------------------

function navLink(href, label, testId) {
  return el('a', {
    href,
    className: 'nav-link',
    'data-testid': testId,
    onClick: (e) => { e.preventDefault(); navigate(href); },
  }, [label]);
}

function navLinkWithBadge(href, label, count, testId) {
  const link = el('a', {
    href,
    className: 'nav-link nav-link-badge',
    'data-testid': testId,
    onClick: (e) => { e.preventDefault(); navigate(href); },
  }, [label]);
  if (count > 0) {
    link.appendChild(el('span', { className: 'nav-badge', 'data-testid': 'todo-badge' }, [String(count)]));
  }
  return link;
}

function renderBottomNav(todoCount) {
  const items = [
    { hash: '#/', label: t('nav.home'), testId: 'bnav-home' },
    { hash: '#/animals', label: t('nav.animals'), testId: 'bnav-animals' },
    { hash: '#/todos', label: t('nav.todos'), testId: 'bnav-todos', badge: todoCount },
    { hash: '#/events', label: t('nav.events'), testId: 'bnav-events' },
    { hash: '#/feed', label: t('nav.feed'), testId: 'bnav-feed' },
  ];

  const nav = el('nav', { className: 'bottom-nav', 'data-testid': 'bottom-nav' });
  for (const item of items) {
    // OI-0154: data-href mirrors the route hash so updateActiveBottomNavItem
    // can toggle the active class on hashchange without rebuilding the bar.
    const btn = el('a', {
      href: item.hash,
      className: 'bnav-item',
      'data-testid': item.testId,
      'data-href': item.hash,
      onClick: (e) => { e.preventDefault(); navigate(item.hash); },
    }, [
      el('span', { className: 'bnav-label' }, [item.label]),
    ]);
    if (item.badge && item.badge > 0) {
      btn.appendChild(el('span', { className: 'nav-badge', 'data-testid': 'bnav-todo-badge' }, [String(item.badge)]));
    }
    nav.appendChild(btn);
  }
  // Reports hub Phase 0 (Nav B): Settings moves under More; Reports and Settings
  // are each one tap from the More sheet.
  nav.appendChild(el('button', {
    type: 'button',
    className: `bnav-item${moreOwnsHash(window.location.hash || '#/') ? ' active' : ''}`,
    'data-testid': 'bnav-more',
    'aria-haspopup': 'dialog',
    'aria-controls': 'more-sheet-wrap',
    'aria-expanded': moreSheet?.isOpen() ? 'true' : 'false',
    onClick: () => openMoreSheet(),
  }, [
    el('span', { className: 'bnav-label' }, [t('nav.more')]),
  ]));
  return nav;
}

/** Reports hub Phase 0: More is active on #/reports, #/reports/..., and #/settings (incl. sub-routes). */
function moreOwnsHash(hash) {
  const h = hash || '#/';
  return navHrefIsActive(h, '#/reports') || navHrefIsActive(h, '#/settings');
}

let moreSheet = null;
let moreSheetTrigger = null;

function setMoreExpanded(open) {
  const value = open ? 'true' : 'false';
  for (const node of document.querySelectorAll('[data-testid="bnav-more"]')) {
    node.setAttribute('aria-expanded', value);
  }
}

function connectedMoreButton() {
  for (const node of document.querySelectorAll('[data-testid="bnav-more"]')) {
    if (node.isConnected) return node;
  }
  return null;
}

function closeMoreSheet() {
  document.removeEventListener('keydown', onMoreSheetKeydown);
  window.removeEventListener('keydown', onMoreSheetKeydown);
  const wasOpen = !!moreSheet?.isOpen();
  moreSheet?.close();
  setMoreExpanded(false);
  const trigger = moreSheetTrigger?.isConnected ? moreSheetTrigger : connectedMoreButton();
  if (wasOpen && trigger?.isConnected && typeof trigger.focus === 'function') trigger.focus();
}

function onMoreSheetKeydown(event) {
  if (event.key !== 'Escape' || !moreSheet?.isOpen()) return;
  event.preventDefault();
  event.stopPropagation();
  closeMoreSheet();
}

function bindMoreSheetKeys() {
  document.removeEventListener('keydown', onMoreSheetKeydown);
  window.removeEventListener('keydown', onMoreSheetKeydown);
  document.addEventListener('keydown', onMoreSheetKeydown);
  window.addEventListener('keydown', onMoreSheetKeydown);
}

function ensureMoreSheetDOM() {
  if (document.getElementById('more-sheet-wrap')) return;
  document.body.appendChild(el('div', {
    className: 'sheet-wrap more-sheet-wrap',
    id: 'more-sheet-wrap',
    'data-testid': 'more-sheet',
  }, [
    el('div', { className: 'sheet-backdrop', 'data-testid': 'more-sheet-backdrop', onClick: () => closeMoreSheet() }),
    el('div', {
      className: 'sheet-panel more-sheet-panel',
      id: 'more-sheet-panel',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': t('nav.more'),
    }),
  ]));
}

function moreSheetRow(href, label, testId) {
  return el('a', {
    href,
    className: 'more-sheet-item',
    'data-testid': testId,
    'data-href': href,
    onClick: (e) => {
      e.preventDefault();
      closeMoreSheet();
      navigate(href);
    },
  }, [label]);
}

function updateMoreSheetActive(hash) {
  const panel = document.getElementById('more-sheet-panel');
  if (!panel) return;
  for (const row of panel.querySelectorAll('.more-sheet-item[data-href]')) {
    const active = navHrefIsActive(hash || '#/', row.getAttribute('data-href') || '');
    row.classList.toggle('active', active);
    if (active) row.setAttribute('aria-current', 'page');
    else row.removeAttribute('aria-current');
  }
}

/** Opens the mobile More bottom sheet (Reports, Settings). */
export function openMoreSheet() {
  ensureMoreSheetDOM();
  if (!moreSheet) moreSheet = new Sheet('more-sheet-wrap');
  const panel = document.getElementById('more-sheet-panel');
  if (!panel) return;
  clear(panel);
  panel.appendChild(el('div', { className: 'sheet-handle' }));
  panel.appendChild(el('nav', { className: 'more-sheet-list', 'data-testid': 'more-sheet-list' }, [
    moreSheetRow('#/reports', t('nav.reports'), 'more-sheet-reports'),
    moreSheetRow('#/settings', t('nav.settings'), 'more-sheet-settings'),
  ]));
  updateMoreSheetActive(window.location.hash || '#/');
  moreSheetTrigger = connectedMoreButton();
  moreSheet.open();
  setMoreExpanded(true);
  bindMoreSheetKeys();
  const first = panel.querySelector('[data-testid="more-sheet-reports"]');
  if (first && typeof first.focus === 'function') first.focus();
}

let versionSheet = null;

function ensureVersionSheetDOM() {
  if (document.getElementById('version-sheet-wrap')) return;
  const title = t('header.versionTitle');
  document.body.appendChild(el('div', {
    className: 'sheet-wrap version-sheet-wrap',
    id: 'version-sheet-wrap',
    'data-testid': 'version-sheet',
  }, [
    el('div', {
      className: 'sheet-backdrop',
      'data-testid': 'version-sheet-backdrop',
      onClick: () => versionSheet?.close(),
    }),
    el('div', {
      className: 'sheet-panel version-sheet-panel',
      id: 'version-sheet-panel',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': title,
    }),
  ]));
}

function roundedPx(value) {
  const n = parseFloat(value);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

/** Safe-area insets from computed padding. A custom property that does not resolve stays 0. */
function readSafeInsetsPx() {
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  probe.style.paddingTop = 'var(--safe-top)';
  probe.style.paddingBottom = 'var(--safe-bottom)';
  document.body.appendChild(probe);
  const computed = window.getComputedStyle(probe);
  const top = roundedPx(computed.paddingTop);
  const bottom = roundedPx(computed.paddingBottom);
  probe.remove();
  return { top, bottom };
}

function versionDiagnosticsLine() {
  const standalone = (typeof window.matchMedia === 'function'
    && window.matchMedia('(display-mode: standalone)').matches)
    || navigator.standalone === true;
  const mode = standalone ? 'standalone' : 'browser';
  const vv = window.visualViewport;
  const vvText = vv && Number.isFinite(vv.height) ? String(Math.round(vv.height)) : '-';
  const screenH = window.screen && window.screen.height;
  const screenText = Number.isFinite(screenH) ? String(Math.round(screenH)) : '0';
  const safe = readSafeInsetsPx();
  return `${mode} \u00b7 inner ${window.innerHeight} \u00b7 vv ${vvText} \u00b7 screen ${screenText} \u00b7 safe ${safe.top}/${safe.bottom}`;
}

function appVersionText() {
  const version = document.querySelector('meta[name="app-version"]')?.content || '';
  return t('header.versionAppVersion', { version });
}

async function copyVersionStamp(full, statusEl) {
  const writeText = navigator.clipboard && navigator.clipboard.writeText;
  const fail = () => {
    if (statusEl.isConnected) statusEl.textContent = t('header.versionCopyFailed');
  };
  if (typeof writeText !== 'function') {
    fail();
    return;
  }
  try {
    await writeText.call(navigator.clipboard, full);
  } catch {
    fail();
    return;
  }
  if (statusEl.isConnected) statusEl.textContent = t('header.versionCopied');
}

/** Opens the App version sheet: full stamp, app version, copy, and screen diagnostics. */
export function openVersionSheet() {
  ensureVersionSheetDOM();
  if (!versionSheet) versionSheet = new Sheet('version-sheet-wrap');
  const panel = document.getElementById('version-sheet-panel');
  if (!panel) return;
  const title = t('header.versionTitle');
  const full = buildStampLabel();
  panel.setAttribute('aria-label', title);
  clear(panel);
  const status = el('div', {
    className: 'version-sheet-copy-status',
    'data-testid': 'version-sheet-copy-status',
    'aria-live': 'polite',
  });
  panel.appendChild(el('div', { className: 'sheet-handle' }));
  panel.appendChild(el('h2', { className: 'version-sheet-title' }, [title]));
  panel.appendChild(el('div', {
    className: 'version-sheet-stamp',
    'data-testid': 'version-sheet-stamp',
  }, [full]));
  panel.appendChild(el('p', {
    className: 'version-sheet-app-version',
    'data-testid': 'version-sheet-app-version',
  }, [appVersionText()]));
  panel.appendChild(el('button', {
    type: 'button',
    className: 'btn btn-green',
    'data-testid': 'version-sheet-copy',
    onClick: () => { copyVersionStamp(full, status); },
  }, [t('header.versionCopy')]));
  panel.appendChild(status);
  panel.appendChild(el('button', {
    type: 'button',
    className: 'btn btn-outline',
    'data-testid': 'version-sheet-close',
    onClick: () => versionSheet?.close(),
  }, [t('header.versionClose')]));
  panel.appendChild(el('p', {
    className: 'version-sheet-diagnostics',
    'data-testid': 'version-sheet-diagnostics',
  }, [versionDiagnosticsLine()]));
  versionSheet.open();
}

// ---------------------------------------------------------------------------
// Sync status sheet — tap feedback for the header dot and the desktop strip
// ---------------------------------------------------------------------------

let syncStatusSheet = null;
let syncStatusTrigger = null;

function closeSyncStatusSheet() {
  document.removeEventListener('keydown', onSyncSheetKeydown);
  window.removeEventListener('keydown', onSyncSheetKeydown);
  const wasOpen = !!syncStatusSheet?.isOpen();
  syncStatusSheet?.close();
  const trigger = syncStatusTrigger;
  if (wasOpen && trigger?.isConnected && typeof trigger.focus === 'function') trigger.focus();
}

function onSyncSheetKeydown(event) {
  if (event.key !== 'Escape' || !syncStatusSheet?.isOpen()) return;
  event.preventDefault();
  event.stopPropagation();
  closeSyncStatusSheet();
}

function bindSyncSheetKeys() {
  document.removeEventListener('keydown', onSyncSheetKeydown);
  window.removeEventListener('keydown', onSyncSheetKeydown);
  document.addEventListener('keydown', onSyncSheetKeydown);
  window.addEventListener('keydown', onSyncSheetKeydown);
}

function ensureSyncStatusSheetDOM() {
  ensureSheetDOM({
    wrapId: 'sync-status-sheet-wrap',
    panelId: 'sync-status-sheet-panel',
    zIndex: 220,
    wrapTestId: 'sync-status-sheet',
    backdropTestId: 'sync-status-sheet-backdrop',
    panelTestId: 'sync-status-sheet-panel',
    onBackdropClick: () => closeSyncStatusSheet(),
  });
  const wrap = document.getElementById('sync-status-sheet-wrap');
  if (wrap) wrap.classList.add('sync-sheet-wrap');
  const panel = document.getElementById('sync-status-sheet-panel');
  if (panel) {
    panel.classList.add('sync-sheet-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
  }
}

function showSyncSheetStatus(message) {
  const status = document.querySelector('#sync-status-sheet-panel [data-testid="sync-sheet-status"]');
  if (status) status.textContent = message;
  announceHeaderSync(message);
}

function renderSyncStatusPanel(panel) {
  const state = getSyncState();
  const health = getSyncHealthSafe(getSyncAdapter());
  const lastPulled = getLastPulledAt();
  const title = t('sync.statusTitle');
  panel.setAttribute('aria-label', title);
  clear(panel);
  panel.appendChild(el('div', { className: 'sheet-handle' }));
  panel.appendChild(el('p', { className: 'sync-sheet-kicker' }, [title]));
  panel.appendChild(el('div', { className: 'sync-sheet-headline' }, [
    renderSyncIcon(state.dotClass),
    el('h2', { className: 'sync-sheet-title', 'data-testid': 'sync-sheet-headline' }, [state.label]),
  ]));
  if (lastPulled) {
    panel.appendChild(el('p', { className: 'sync-sheet-meta', 'data-testid': 'sync-sheet-last-refresh' }, [
      t('sync.lastRefreshLine', { time: formatSyncClock(lastPulled) }),
    ]));
  }
  panel.appendChild(el('p', { className: 'sync-sheet-meta', 'data-testid': 'sync-sheet-queue' }, [
    t('sync.queuedChanges', { count: health.queueLength }),
  ]));
  panel.appendChild(el('p', { className: 'sync-sheet-meta', 'data-testid': 'sync-sheet-failed' }, [
    t('sync.failedWrites', { count: health.deadLetterCount }),
  ]));
  panel.appendChild(el('div', {
    className: 'sync-sheet-status',
    'data-testid': 'sync-sheet-status',
    'aria-live': 'polite',
  }));
  const hasDead = health.deadLetterCount > 0;
  panel.appendChild(el('button', {
    type: 'button',
    className: 'btn btn-green',
    'data-testid': 'sync-sheet-primary',
    onClick: (e) => { runSyncSheetAction(e.currentTarget); },
  }, [hasDead ? t('sync.retryFailedWrites') : t('sync.retryRefreshNow')]));
  if (hasDead) {
    panel.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-outline',
      'data-testid': 'sync-export-failed-btn',
      onClick: () => {
        const payload = downloadFailedWrites(getSyncAdapter(), { buildStamp: buildStampLabel() });
        showSyncSheetStatus(t('sync.savedFailedWrites', { count: payload.count }));
      },
    }, [t('sync.exportFailedWrites')]));
  }
  panel.appendChild(el('button', {
    type: 'button',
    className: 'btn btn-outline',
    'data-testid': 'sync-sheet-close',
    onClick: () => closeSyncStatusSheet(),
  }, [t('sync.close')]));
}

async function runSyncSheetAction(button) {
  if (button) button.disabled = true;
  const result = await runSyncRecovery(getSyncAdapter(), { onStatus: showSyncSheetStatus });
  refreshSyncIndicator();
  const panel = document.getElementById('sync-status-sheet-panel');
  if (panel && syncStatusSheet?.isOpen()) {
    renderSyncStatusPanel(panel);
    showSyncSheetStatus(result.outcome);
  }
}

/** Opens the Sync status sheet and returns focus to `triggerEl` on close. */
export function openSyncStatusSheet(triggerEl) {
  ensureSyncStatusSheetDOM();
  if (!syncStatusSheet) syncStatusSheet = new Sheet('sync-status-sheet-wrap');
  syncStatusTrigger = triggerEl || null;
  const panel = document.getElementById('sync-status-sheet-panel');
  if (!panel) return;
  renderSyncStatusPanel(panel);
  bindSyncSheetKeys();
  syncStatusSheet.open();
  announceHeaderSync(getSyncState().label);
  panel.querySelector('[data-testid="sync-sheet-primary"]')?.focus();
}

// ---------------------------------------------------------------------------
// Field mode pill (SP-8)
// ---------------------------------------------------------------------------

function renderFieldModePill() {
  const isFieldMode = getFieldMode();
  const isFieldHome = (window.location.hash || '#/') === '#/field';

  let pillText, pillClass, pillHandler;

  if (!isFieldMode) {
    pillText = '\u229E Field';
    pillClass = 'btn btn-outline btn-xs';
    pillHandler = () => {
      window.sessionStorage.setItem('gtho_field_mode_return', window.location.hash || '#/');
      setFieldMode(true);
      navigate('#/field');
    };
  } else if (isFieldHome) {
    pillText = '\u2190 Detail';
    pillClass = 'btn btn-green btn-xs';
    pillHandler = () => {
      setFieldMode(false);
      const returnTo = window.sessionStorage.getItem('gtho_field_mode_return') || '#/';
      window.sessionStorage.removeItem('gtho_field_mode_return');
      // Navigate to a blank hash first to force the router to re-render
      // even if returnTo matches current hash (e.g., both #/)
      navigate('');
      setTimeout(() => navigate(returnTo), 10);
    };
  } else {
    pillText = '\u2302 Home';
    pillClass = 'btn btn-green btn-xs';
    pillHandler = () => navigate('#/field');
  }

  return el('button', {
    className: `${pillClass} header-field-pill`,
    'data-testid': 'header-field-mode-toggle',
    onClick: pillHandler,
  }, [pillText]);
}

// ---------------------------------------------------------------------------
// Sidebar nav helpers (SP-5)
// ---------------------------------------------------------------------------

// OI-0154: each nav-item carries `data-href` equal to its route hash so the
// hashchange listener (`updateActiveSidebarItem` / `updateActiveBottomNavItem`)
// can toggle the `active` class without re-running renderHeader. Pre-OI-0153
// the active class refreshed indirectly via the destructive operationMembers
// rebuild; OI-0153 made that surgical, surfacing the latent gap that the
// active-class state had no other update path.
function sidebarNavItem(href, label, currentHash, testId) {
  const isActive = navHrefIsActive(currentHash, href);
  return el('button', {
    className: `dsk-nav-item${isActive ? ' active' : ''}`,
    'data-testid': testId,
    'data-href': href,
    onClick: () => navigate(href),
  }, [label]);
}

/** #449: sidebar "Milk" item after Feed; hidden unless dairy is visible. */
function milkNavItem(currentHash) {
  const item = sidebarNavItem('#/milk', 'Milk', currentHash, 'nav-milk');
  item.hidden = !isDairyVisibleNow();
  return item;
}

function updateMilkNavItem(sidebar) {
  const item = sidebar?.querySelector('[data-testid="nav-milk"]');
  if (item) item.hidden = !isDairyVisibleNow();
}

function sidebarNavItemBadge(href, label, count, currentHash, testId) {
  const isActive = navHrefIsActive(currentHash, href);
  const children = [label];
  if (count > 0) children.push(el('span', { className: 'dsk-nav-badge' }, [String(count)]));
  return el('button', {
    className: `dsk-nav-item${isActive ? ' active' : ''}`,
    'data-testid': testId,
    'data-href': href,
    onClick: () => navigate(href),
  }, children);
}

function renderSyncStrip() {
  const state = getSyncState();

  return el('div', {
    className: 'dsk-sync-strip',
    'data-testid': 'dsk-sync-strip',
    'data-sync-state': state.dotClass,
    role: 'button',
    tabIndex: '0',
    onClick: (e) => openSyncStatusSheet(e.currentTarget),
    onKeyDown: (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openSyncStatusSheet(e.currentTarget);
      }
    },
  }, [
    renderSyncIcon(state.dotClass),
    el('span', { className: 'sync-label' }, [state.label]),
  ]);
}

function updateBadges() {
  const count = getOpenTodoCount();
  const desktopBadge = document.querySelector('[data-testid="todo-badge"]');
  if (desktopBadge) {
    desktopBadge.textContent = count > 0 ? String(count) : '';
    desktopBadge.style.display = count > 0 ? '' : 'none';
  } else if (count > 0) {
    const todosLink = document.querySelector('[data-testid="nav-todos"]');
    if (todosLink) {
      todosLink.appendChild(el('span', { className: 'nav-badge', 'data-testid': 'todo-badge' }, [String(count)]));
    }
  }
  const mobileBadge = document.querySelector('[data-testid="bnav-todo-badge"]');
  if (mobileBadge) {
    mobileBadge.textContent = count > 0 ? String(count) : '';
    mobileBadge.style.display = count > 0 ? '' : 'none';
  }
}

// ---------------------------------------------------------------------------
// Feedback & Help sheet (SP-6)
// ---------------------------------------------------------------------------

let feedbackSheet = null;

/** Build flag VITE_GTHO_ASSISTANT=1 includes the control; it stays hidden until the
 * backend answers with config (a 403 for a non-allowlisted operation keeps it hidden). */
function renderAssistantControl(operationId) {
  if (import.meta.env.VITE_GTHO_ASSISTANT !== '1' || !operationId) return null;
  const button = el('button', {
    className: 'btn btn-outline btn-xs',
    style: { fontSize: '11px', fontWeight: '500', padding: '3px 10px' },
    'data-testid': 'header-assistant-btn',
  }, ['\uD83C\uDF99 Assistant']);
  button.hidden = true;
  import('../features/assistant/client/wiring.js')
    .then(module => module.mountHeaderAssistant(button, { operationId, getUser, openFeedbackSheet, screen: getScreenFromHash, buildStamp: typeof __BUILD_STAMP__ !== 'undefined' ? __BUILD_STAMP__ : null }))
    .catch(() => { button.hidden = true; });
  return button;
}

function ensureFeedbackSheetDOM() {
  if (document.getElementById('fb-sheet-wrap')) return;
  document.body.appendChild(el('div', { className: 'sheet-wrap', id: 'fb-sheet-wrap', style: { zIndex: '210' } }, [
    el('div', { className: 'sheet-backdrop', onClick: () => feedbackSheet?.close() }),
    el('div', { className: 'sheet-panel', id: 'fb-sheet-panel', style: { maxHeight: 'min(90dvh, 90vh)', overflowY: 'auto' } }),
  ]));
}

function getScreenFromHash() {
  const hash = window.location.hash || '#/';
  // Reports hub Phase 0: `#/reports/<key>` is still the Reports screen.
  if (hash.split('?')[0].startsWith('#/reports/')) return 'reports';
  const map = { '#/': 'dashboard', '#/animals': 'animals', '#/events': 'rotation-calendar', '#/locations': 'locations', '#/feed': 'feed', '#/feed-budget': 'feed-budget', '#/todos': 'todos', '#/reports': 'reports', '#/settings': 'settings', '#/field': 'field-mode' };
  return map[hash.split('?')[0]] || 'other';
}

export function openFeedbackSheet(type, operationId, options = {}) {
  ensureFeedbackSheetDOM();
  if (!feedbackSheet) feedbackSheet = new Sheet('fb-sheet-wrap');
  const panel = document.getElementById('fb-sheet-panel');
  if (!panel) return;
  clear(panel);
  panel.appendChild(el('div', { className: 'sheet-handle' }));

  const isFeedback = type === 'feedback';
  const title = isFeedback ? 'Leave feedback' : 'Get help';
  const placeholder = isFeedback ? 'What did you notice? What did you expect?' : 'Describe what you need help with\u2026';

  const screen = getScreenFromHash();
  let selectedCategory = null;

  panel.appendChild(el('div', { style: { fontSize: '16px', fontWeight: '600', marginBottom: '10px' } }, [title]));

  // Context tag
  panel.appendChild(el('div', { className: 'ctx-tag', style: { display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '4px 10px', background: 'var(--bg2)', border: '0.5px solid var(--border)', borderRadius: 'var(--radius)', fontSize: '12px', color: 'var(--text2)', marginBottom: '14px' } }, [screen]));

  // Category pills
  panel.appendChild(el('div', { style: { fontSize: '13px', color: 'var(--text2)', marginBottom: '8px' } }, ['Category']));
  const categories = [
    { key: 'roadblock', label: '\uD83D\uDEA7 Roadblock', cls: 'cp-roadblock' },
    { key: 'bug', label: 'Bug', cls: 'cp-bug' },
    { key: 'ux', label: 'UX friction', cls: 'cp-ux' },
    { key: 'feature', label: 'Missing feature', cls: 'cp-feature' },
    { key: 'calc', label: 'Calculation', cls: 'cp-calc' },
    { key: 'idea', label: 'Idea', cls: 'cp-idea' },
    { key: 'question', label: 'Question', cls: 'cp-question' },
  ];
  const pillsEl = el('div', { className: 'cat-pills', style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '14px' } });

  function renderPills() {
    clear(pillsEl);
    for (const cat of categories) {
      const isActive = selectedCategory === cat.key;
      pillsEl.appendChild(el('button', {
        type: 'button',
        className: `cat-pill ${cat.cls}${isActive ? ' sel' : ''}`,
        style: { padding: '6px 14px', borderRadius: '20px', fontSize: '13px', fontWeight: cat.key === 'roadblock' ? '700' : '500', cursor: 'pointer', border: '0.5px solid var(--border2)', background: 'transparent', color: 'var(--text2)' },
        onClick: () => { selectedCategory = cat.key; renderPills(); },
      }, [cat.label]));
    }
  }
  renderPills();
  panel.appendChild(pillsEl);

  // Area dropdown
  const areaSelect = el('select', {}, [
    el('option', { value: '' }, ['\u2014 pick area \u2014']),
    ...['dashboard', 'animals', 'rotation-calendar', 'locations', 'feed', 'feed-budget', 'harvest', 'field-mode', 'reports', 'todos', 'settings', 'sync', 'other'].map(a =>
      el('option', { value: a, selected: a === screen }, [a.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase())])),
  ]);
  panel.appendChild(el('div', { className: 'field', style: { marginTop: '10px' } }, [el('label', {}, ['Area']), areaSelect]));

  // Priority (Get Help only)
  let prioritySelect = null;
  if (!isFeedback) {
    prioritySelect = el('select', {}, [
      el('option', { value: 'normal' }, ['Normal']),
      el('option', { value: 'high' }, ['High \u2014 blocking my work']),
      el('option', { value: 'urgent' }, ['Urgent \u2014 data at risk']),
      el('option', { value: 'low' }, ['Low \u2014 when you get a chance']),
    ]);
    panel.appendChild(el('div', { className: 'field' }, [el('label', {}, ['Priority']), prioritySelect]));
  }

  // Note
  const noteTextarea = el('textarea', { placeholder, style: { width: '100%', minHeight: '80px', padding: '8px', border: '0.5px solid var(--border2)', borderRadius: 'var(--radius)', fontSize: '14px', background: 'var(--bg)', color: 'var(--text)', fontFamily: 'inherit', resize: 'vertical', boxSizing: 'border-box' } });
  panel.appendChild(el('div', { className: 'field' }, [el('label', {}, ['Note']), noteTextarea]));

  const statusEl = el('div', { className: 'auth-error' });
  panel.appendChild(statusEl);

  // The structured review binding is injected by the flag-gated assistant wiring
  // (options.mountFeedbackReview), so a flag-off build ships no feedback-module code.
  if (options.feedbackSession && typeof options.mountFeedbackReview !== 'function') throw new Error('feedback-review-binding-required');
  const structured = options.feedbackSession ? options.mountFeedbackReview(panel,options.feedbackSession,{ ...options,onSession: async snapshot => { noteTextarea.readOnly = !!snapshot.item.firstNote;await options.onSession?.(snapshot); } }) : null;
  if (structured) { noteTextarea.value = options.feedbackSession.item.firstNote?.value || '';noteTextarea.readOnly = !!options.feedbackSession.item.firstNote; }
  // Buttons
  panel.appendChild(el('div', { className: 'btn-row' }, [
    el('button', { className: 'btn btn-green', onClick: async () => {
      clear(statusEl);
      if (structured) {
        try {
          const handoff = await structured.confirm(noteTextarea.value);
          if (!handoff) { statusEl.textContent = 'Review the populated fields, then confirm this revision.'; return; }
          if (typeof options.fileConfirmed !== 'function') throw new Error('confirmed-feedback-filing-binding-required');
          const reports = await options.fileConfirmed(handoff);
          if (!Array.isArray(reports) || !reports.some(report => report.state === 'local_save')) throw new Error('confirmed-local-save-evidence-required');
          for (const report of reports || []) await structured.delivery(report);
          feedbackSheet.close();
        } catch (error) { statusEl.textContent = error.message; }
        return;
      }
      if (!selectedCategory) { statusEl.appendChild(el('span', {}, ['Select a category'])); return; }
      if (!noteTextarea.value.trim()) { statusEl.appendChild(el('span', {}, ['Note is required'])); return; }
      try {
        const user = getUser();
        const rec = SubmissionEntity.create({
          operationId, submitterId: user?.id || null,
          type, category: selectedCategory,
          area: areaSelect.value || null, screen,
          priority: prioritySelect?.value || 'normal',
          note: noteTextarea.value.trim(),
          version: typeof __BUILD_STAMP__ !== 'undefined' ? __BUILD_STAMP__ : 'dev',
        });
        add('submissions', rec, SubmissionEntity.validate, SubmissionEntity.toSupabaseShape, 'submissions');
        feedbackSheet.close();
      } catch (err) { statusEl.appendChild(el('span', {}, [err.message])); }
    } }, ['Save note']),
    el('button', { className: 'btn btn-outline', onClick: () => feedbackSheet.close() }, ['Cancel']),
  ]));

  feedbackSheet.open();
  return structured;
}
