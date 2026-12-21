/* global __BUILD_STAMP__ */
/** @file "What's new" dialog and the one-time "App updated" notice. */

import { t } from '../i18n/i18n.js';
import { el } from '../ui/dom.js';
import { ensureSheetDOM, Sheet } from '../ui/sheet.js';
import { showToast } from '../ui/toast.js';
import { latestReleaseId, RELEASE_NOTES } from '../data/release-notes.js';
import { isUpdateBannerShowing } from './banner.js';
import { wasControlledAtPageStart, whenUpdateBannerSettled } from './update.js';

export const LAST_SEEN_KEY = 'gtho_whats_new_last_seen';

const WRAP_ID = 'whats-new-wrap';
const TITLE_ID = 'whats-new-title';
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
/** Release id: YYYY-MM-DD plus an optional same-day letter (`2026-12-20b`). Compared as text. */
const RELEASE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})([a-z])?$/;

let sheet = null;
let escapeBound = false;
let returnTrigger = null;
let announcedThisLoad = false;

/**
 * "Month D, YYYY" from a `YYYY-MM-DD` string. Splits the string so a
 * timezone cannot move the calendar day.
 * @param {string} iso
 * @returns {string}
 */
export function formatReleaseDate(iso) {
  if (typeof iso !== 'string') return '';
  const parts = iso.split('-');
  if (parts.length !== 3) return '';
  const [year, monthText, dayText] = parts;
  if (!/^\d{4}$/.test(year)) return '';
  if (!/^\d{1,2}$/.test(monthText) || !/^\d{1,2}$/.test(dayText)) return '';
  const month = Number(monthText);
  const day = Number(dayText);
  if (month < 1 || month > 12 || day < 1 || day > 31) return '';
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

function isReleaseKeyShape(id) {
  return typeof id === 'string' && RELEASE_KEY_RE.test(id);
}

/**
 * @param {string} stored
 * @param {string} latest
 * @returns {boolean}
 */
function isNewerReleaseKey(stored, latest) {
  return isReleaseKeyShape(stored) && isReleaseKeyShape(latest) && stored > latest;
}

/**
 * Last-seen decision for one signed-in load.
 * A date-shaped stored key newer than the latest entry (a rollback onto an
 * older bundle) stores the current latest quietly. The only id this app
 * writes is that latest id.
 * @param {{ releases: Array<{id: string}>, lastSeen: string|null, brandNewDevice: boolean, storageError: boolean }} input
 * @returns {{ action: 'none'|'notice'|'silent-store', storeId: string|null }}
 */
export function decideReleaseNotice({ releases, lastSeen, brandNewDevice, storageError }) {
  try {
    if (storageError) return { action: 'none', storeId: null };
    const list = Array.isArray(releases) ? releases : [];
    if (list.length === 0) return { action: 'none', storeId: null };
    const latest = list[0] && list[0].id;
    if (!latest) return { action: 'none', storeId: null };
    if (lastSeen == null) {
      if (brandNewDevice) return { action: 'silent-store', storeId: latest };
      return { action: 'notice', storeId: latest };
    }
    if (lastSeen === latest) return { action: 'none', storeId: null };
    const index = list.findIndex((entry) => entry && entry.id === lastSeen);
    if (index > 0) return { action: 'notice', storeId: latest };
    if (index < 0 && isNewerReleaseKey(String(lastSeen), latest)) {
      return { action: 'silent-store', storeId: latest };
    }
    return { action: 'notice', storeId: latest };
  } catch {
    return { action: 'none', storeId: null };
  }
}

/** @returns {{ error: boolean, value: string|null }} */
export function readLastSeenRelease() {
  try {
    if (typeof localStorage === 'undefined' || localStorage == null) {
      return { error: true, value: null };
    }
    const value = localStorage.getItem(LAST_SEEN_KEY);
    return { error: false, value };
  } catch {
    return { error: true, value: null };
  }
}

/** @param {string|null} id @returns {boolean} */
export function writeLastSeenRelease(id) {
  try {
    if (typeof localStorage === 'undefined' || localStorage == null) return false;
    if (id == null || id === '') return false;
    localStorage.setItem(LAST_SEEN_KEY, id);
    return true;
  } catch {
    return false;
  }
}

function isDevBuild() {
  return typeof __BUILD_STAMP__ === 'undefined' || __BUILD_STAMP__ === 'dev';
}

function isTestMode() {
  return import.meta.env.MODE === 'test';
}

/**
 * Apply the last-seen decision. A showing update banner leaves the key unchanged.
 * Storage errors show no notice.
 * @param {object} [input]
 * @returns {{ action: 'none'|'notice'|'silent-store', storeId: string|null }}
 */
export function runAppUpdateNotice({
  isDev = false,
  isTest = false,
  bannerShowing = false,
  brandNewDevice = false,
  releases = RELEASE_NOTES,
  readLastSeen = readLastSeenRelease,
  writeLastSeen = writeLastSeenRelease,
  showNotice = showAppUpdatedToast,
} = {}) {
  try {
    if (isDev || isTest) return { action: 'none', storeId: null };
    if (bannerShowing) return { action: 'none', storeId: null };
    let read;
    try {
      read = readLastSeen();
    } catch {
      return { action: 'none', storeId: null };
    }
    const decision = decideReleaseNotice({
      releases,
      lastSeen: read && !read.error ? read.value : null,
      brandNewDevice,
      storageError: !!(read && read.error),
    });
    if (decision.action === 'none' || !decision.storeId) return decision;
    let wrote = false;
    try {
      wrote = writeLastSeen(decision.storeId) !== false;
    } catch {
      wrote = false;
    }
    if (!wrote) return { action: 'none', storeId: null };
    if (decision.action === 'notice') {
      try { showNotice(); } catch { /* notice must not crash the shell */ }
    }
    return decision;
  } catch {
    return { action: 'none', storeId: null };
  }
}

/** Toast: "App updated" with a "What's new" action. Hidden while the update banner is up. */
export function showAppUpdatedToast() {
  if (isUpdateBannerShowing()) return;
  showToast(t('whatsNew.updated'), 'whats-new-updated-toast', {
    duration: 10000,
    action: {
      label: t('whatsNew.open'),
      onClick: () => openWhatsNew({ trigger: null }),
    },
  });
}

/**
 * Once per signed-in page load, after the update check has settled.
 * No-op when the baked stamp is `dev` or the runner is in test mode.
 */
export function maybeAnnounceAppUpdate() {
  if (announcedThisLoad) return;
  announcedThisLoad = true;
  if (isTestMode() || isDevBuild()) return;
  whenUpdateBannerSettled().then((bannerShowing) => {
    if (bannerShowing || isUpdateBannerShowing()) return;
    runAppUpdateNotice({
      isDev: isDevBuild(),
      isTest: isTestMode(),
      bannerShowing: false,
      brandNewDevice: !wasControlledAtPageStart(),
    });
  }).catch(() => {
    // A failed wait is not a notice.
  });
}

function renderHighlightList(highlights) {
  return el('ul', { className: 'whats-new-highlights' }, (highlights || []).map((line) => (
    el('li', {}, [line])
  )));
}

function renderEntry(entry) {
  return el('article', {
    className: 'whats-new-entry',
    'data-testid': `whats-new-entry-${entry.id}`,
  }, [
    el('p', { className: 'whats-new-date' }, [formatReleaseDate(entry.date)]),
    el('h3', { className: 'whats-new-entry-title' }, [entry.title]),
    renderHighlightList(entry.highlights),
  ]);
}

function renderCollapsedEntry(entry) {
  return el('details', {
    className: 'whats-new-details',
    'data-testid': `whats-new-entry-${entry.id}`,
  }, [
    el('summary', { className: 'whats-new-summary' }, [
      el('span', { className: 'whats-new-date' }, [formatReleaseDate(entry.date)]),
      el('span', { className: 'whats-new-entry-title' }, [entry.title]),
    ]),
    renderHighlightList(entry.highlights),
  ]);
}

/** Body of the dialog. Exported so an empty list can be rendered in tests. */
export function renderWhatsNewBody(notes) {
  const list = Array.isArray(notes) ? notes : [];
  if (list.length === 0) {
    return el('div', { className: 'whats-new-body' }, [
      el('p', { className: 'whats-new-empty' }, [t('whatsNew.empty')]),
    ]);
  }
  const [latest, ...earlier] = list;
  const children = [
    el('div', { className: 'whats-new-latest', 'data-testid': 'whats-new-latest' }, [
      renderEntry(latest),
    ]),
  ];
  if (earlier.length > 0) {
    children.push(el('section', { className: 'whats-new-earlier', 'data-testid': 'whats-new-earlier' }, [
      el('h3', { className: 'whats-new-earlier-heading' }, [t('whatsNew.earlier')]),
      ...earlier.map((entry) => renderCollapsedEntry(entry)),
    ]));
  }
  return el('div', { className: 'whats-new-body' }, children);
}

function renderPanelChildren() {
  return [
    el('div', { className: 'whats-new-header' }, [
      el('h2', { className: 'whats-new-title', id: TITLE_ID }, [t('whatsNew.title')]),
      el('button', {
        type: 'button',
        className: 'btn btn-outline btn-sm whats-new-close',
        'data-testid': 'whats-new-close',
        'aria-label': t('whatsNew.closeLabel'),
        onClick: () => closeWhatsNew(),
      }, [t('whatsNew.close')]),
    ]),
    renderWhatsNewBody(RELEASE_NOTES),
  ];
}

function paintPanel(panel) {
  while (panel.firstChild) panel.removeChild(panel.firstChild);
  for (const node of renderPanelChildren()) panel.appendChild(node);
  panel.classList.add('whats-new-panel');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', TITLE_ID);
}

function onEscape(event) {
  if (event.key !== 'Escape') return;
  const wrap = document.getElementById(WRAP_ID);
  if (!wrap || !wrap.classList.contains('open')) return;
  event.preventDefault();
  event.stopPropagation();
  closeWhatsNew();
}

function bindEscape() {
  if (escapeBound || typeof document === 'undefined') return;
  document.addEventListener('keydown', onEscape);
  escapeBound = true;
}

function unbindEscape() {
  if (!escapeBound || typeof document === 'undefined') return;
  document.removeEventListener('keydown', onEscape);
  escapeBound = false;
}

/**
 * Open the What's new sheet. Stores the latest release id.
 * @param {{ trigger?: Element|null }} [opts]
 */
export function openWhatsNew({ trigger } = {}) {
  try {
    const latest = latestReleaseId();
    if (latest) writeLastSeenRelease(latest);
  } catch {
    // Opening still works when storage throws.
  }
  returnTrigger = trigger || null;
  if (typeof document === 'undefined') return;
  ensureSheetDOM({
    wrapId: WRAP_ID,
    panelId: 'whats-new-panel',
    panelTestId: 'whats-new-dialog',
    onBackdropClick: () => closeWhatsNew(),
    panelChildren: () => [],
  });
  const wrap = document.getElementById(WRAP_ID);
  const panel = wrap && wrap.querySelector('.sheet-panel');
  if (panel) paintPanel(panel);
  if (!sheet) sheet = new Sheet(WRAP_ID);
  sheet.open();
  bindEscape();
  const closeBtn = document.querySelector('[data-testid="whats-new-close"]');
  if (closeBtn && typeof closeBtn.focus === 'function') {
    try { closeBtn.focus(); } catch { /* focus can be unavailable */ }
  }
}

/** Close the sheet. Returns focus to the trigger when it is still connected. */
export function closeWhatsNew() {
  try {
    unbindEscape();
    if (typeof document === 'undefined') {
      returnTrigger = null;
      return;
    }
    const wrap = document.getElementById(WRAP_ID);
    if (!wrap || !wrap.classList.contains('open')) {
      returnTrigger = null;
      return;
    }
    if (sheet) sheet.close();
    const trigger = returnTrigger;
    returnTrigger = null;
    if (trigger && trigger.isConnected && typeof trigger.focus === 'function') {
      try { trigger.focus(); } catch { /* focus can be unavailable */ }
    }
  } catch {
    returnTrigger = null;
  }
}
