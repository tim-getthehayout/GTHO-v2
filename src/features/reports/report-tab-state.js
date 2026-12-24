/** @file Reports screen active-tab state, kept store-free so other screens
 * (e.g. the Feed card's "Open in Reports", #377) can pick a tab before routing. */
let activeTab = 'feed';
/** Reports hub Phase 0: set by setReportsTab, consumed once by the next Reports render. */
let pendingTab = null;

export function getReportsTab() {
  return activeTab;
}

export function setReportsTab(key) {
  if (typeof key === 'string' && key) {
    activeTab = key;
    pendingTab = key;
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
