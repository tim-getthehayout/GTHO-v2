import { el } from '../../../ui/dom.js';
import { t } from '../../../i18n/i18n.js';
import { getAll, subscribe, getActiveFarmId } from '../../../data/store.js';
import { getUnitSystem } from '../../../utils/preferences.js';
import { renderWeightSheetMarkup } from '../../health/weight.js';
import { renderBcsSheetMarkup } from '../../health/bcs.js';
import { renderTreatmentSheetMarkup } from '../../health/treatment.js';
import { renderBreedingSheetMarkup } from '../../health/breeding.js';
import { renderHeatSheetMarkup } from '../../health/heat.js';
import { renderCalvingSheetMarkup } from '../../health/calving.js';
import { isUnweanedAdgReleased } from '../../../data/schema-release.js';
import {
  unsubs,
  selectedGroupIds,
  setUnsubs,
  setSelectedGroupIds,
} from '../state/animals-state.js';
import { createAnimalFilterPipeline } from '../filters/animal-filter-pipeline.js';
import { createAnimalsActionsBar } from './animals-actions-bar.js';
import { createGroupsList } from '../groups/groups-list.js';
import { createAnimalList } from '../list/animal-list.js';
import { createAnimalFilterHeader } from '../filters/animal-filter-header.js';

// ─── Main Entry ─────────────────────────────────────────────────────────

export function renderAnimalsScreen(container) {
  unsubs.forEach(fn => fn());
  setUnsubs([]);
  // Visit-local. A new visit starts unchecked. Not stored.
  const visit = {
    includeRechecks: false,
    visibleAnimalIds: [],
    visibleRecheckIds: [],
  };

  const operations = getAll('operations');
  const farms = getAll('farms');
  if (!operations.length || !farms.length) {
    container.appendChild(el('div', { className: 'empty' }, [t('error.generic')]));
    return;
  }
  const operationId = operations[0].id;
  const farmId = getActiveFarmId() || farms[0].id;
  const unitSys = getUnitSystem();

  // ── Containers ──
  const filterWrap = el('div', { className: 'agc-wrap' });
  const adgConfirm = isUnweanedAdgReleased()
    ? el('div', { 'data-testid': 'adg-confirm', role: 'status' })
    : null;
  const actionsBar = el('div', {
    className: 'animals-actions-bar',
    'data-testid': 'animals-actions-bar',
    role: 'group',
    'aria-label': 'Animals actions',
  });
  const groupsCard = el('div', { className: 'card', style: { marginBottom: '8px' } });
  const showingWrap = el('div', { 'data-testid': 'animals-showing-wrap' });
  const animalListWrap = el('div', { 'data-testid': 'animals-list' });
  visit.latestBatchAnimals = [];

  container.appendChild(filterWrap);
  if (adgConfirm) container.appendChild(adgConfirm);
  container.appendChild(actionsBar);
  container.appendChild(groupsCard);
  container.appendChild(showingWrap);
  container.appendChild(animalListWrap);

  // Health sheet wrappers
  container.appendChild(renderWeightSheetMarkup());
  container.appendChild(renderBcsSheetMarkup());
  container.appendChild(renderTreatmentSheetMarkup());
  container.appendChild(renderBreedingSheetMarkup());
  container.appendChild(renderHeatSheetMarkup());
  container.appendChild(renderCalvingSheetMarkup());

  Object.assign(visit, { container, operationId, farmId, unitSys, filterWrap, adgConfirm, actionsBar, groupsCard, showingWrap, animalListWrap });
  Object.assign(visit, createAnimalFilterPipeline(visit));
  Object.assign(visit, createAnimalsActionsBar(visit));
  Object.assign(visit, createGroupsList(visit));
  Object.assign(visit, createAnimalList(visit));
  Object.assign(visit, createAnimalFilterHeader(visit));
  const { pruneChildFilters, renderFilterHeader, renderActionsBar, renderGroupsList, renderAnimalList, renderShowingLine } = visit;

  // ── Render functions ──
  /** #532: a selected group id with no live group (archived or deleted since) is dropped. */
  function dropStaleSelectedGroups() {
    const live = new Set(getAll('groups').filter(g => !g.archivedAt).map(g => g.id));
    const kept = [...selectedGroupIds].filter(id => live.has(id));
    if (kept.length === selectedGroupIds.size) return;
    setSelectedGroupIds(new Set(kept));
    pruneChildFilters();
  }

  function renderAll() {
    dropStaleSelectedGroups();
    renderFilterHeader();
    renderShowingLine();
    renderActionsBar();
    renderGroupsList();
    renderAnimalList();
  }

  visit.renderAll = renderAll;
  renderAll();

  // Subscriptions
  const reRenderAll = () => renderAll();
  unsubs.push(subscribe('groups', reRenderAll));
  unsubs.push(subscribe('animalClasses', reRenderAll));
  unsubs.push(subscribe('animals', reRenderAll));
  unsubs.push(subscribe('animalGroupMemberships', reRenderAll));
  unsubs.push(subscribe('animalWeightRecords', () => renderAnimalList()));
  unsubs.push(subscribe('animalBcsScores', () => renderAnimalList()));
}
