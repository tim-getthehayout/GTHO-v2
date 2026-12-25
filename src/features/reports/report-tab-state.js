/** @file Reports screen active-tab state, kept store-free so other screens
 * (e.g. the Feed card's "Open in Reports", #377) can pick a tab before routing. */
let activeTab = 'feed';
/** Reports hub Phase 0: set by setReportsTab, consumed once by the next Reports render.
 * A known report key while the hub is already showing is applied immediately; the pending key is left for the reports render to consume. */
let pendingTab = null;
const reportRouteKeys = new Set();

/** Report route keys, registered by the reports screen so this module stays store-free. */
export function registerReportRouteKeys(keys) {
  reportRouteKeys.clear();
  for (const key of keys || []) reportRouteKeys.add(key);
}

export function getReportsTab() {
  return activeTab;
}

/** Hub is `#/reports`, or `#/reports?…` whose `tab` is not a report route key. */
function reportsHubHash(hash) {
  const raw = hash || '';
  const q = raw.indexOf('?');
  const path = q < 0 ? raw : raw.slice(0, q);
  if (path !== '#/reports') return false;
  if (q < 0) return true;
  const tab = new URLSearchParams(raw.slice(q + 1)).get('tab');
  return !reportRouteKeys.has(tab);
}

function replaceHash(next) {
  const oldURL = window.location.href;
  window.history.replaceState(window.history.state, '', next);
  const HashChange = globalThis.HashChangeEvent;
  const event = typeof HashChange === 'function'
    ? new HashChange('hashchange', { oldURL, newURL: window.location.href })
    : new Event('hashchange');
  window.dispatchEvent(event);
}

function applyHubTabNow(key) {
  if (!reportRouteKeys.has(key)) return;
  if (typeof window === 'undefined' || !window.location || typeof window.history?.replaceState !== 'function') return;
  if (!reportsHubHash(window.location.hash || '')) return;
  // Leave pendingTab for the reports render: renderReportRoute consumes it when the
  // router handles the synchronous hashchange, and renderReportsScreen consumes it
  // for direct callers that have no mounted router.
  replaceHash(`#/reports/${key}`);
}

export function setReportsTab(key) {
  if (typeof key === 'string' && key) {
    activeTab = key;
    pendingTab = key;
    applyHubTabNow(key);
  }
}

/**
 * Returns the tab key passed to setReportsTab since the last consume, then clears it.
 * The default `activeTab = 'feed'` never counts as pending.
 * @returns {string|null}
 */
export function consumePendingReportsTab() {
  const key = pendingTab;
  pendingTab = null;
  return key;
}
