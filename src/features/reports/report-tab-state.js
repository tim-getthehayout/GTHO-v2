/** @file Reports screen active-tab state, kept store-free so other screens
 * (e.g. the Feed card's "Open in Reports", #377) can pick a tab before routing. */
let activeTab = 'feed';

export function getReportsTab() {
  return activeTab;
}

export function setReportsTab(key) {
  if (typeof key === 'string' && key) activeTab = key;
}
