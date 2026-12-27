/** @file Feed screen — CP-24+. Feed types, batches, delivery, checks. */
// #486: the screen shell, batch list and tab / filter orchestration live here.
// The Feed Day Goal banner, Feed Types sheet, Batch Details and Batch sheets
// live in sibling modules; every public export is re-exported below so callers
// and tests import from feed/index.js unchanged.
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { getAll, update, subscribe } from '../../data/store.js';
import '../../calcs/feed-forage.js';
import * as BatchEntity from '../../entities/batch.js';
import { deleteBatchWithLocations } from './batch-balances.js';
import { isCertificationCaptureReleased } from '../../data/schema-release.js';
import {
  indexBalancesByBatch, indexById, batchPlaceLines, groupFeedByLocation, readFeedView, writeFeedView, countLabel,
} from './feed-by-location.js';
import { renderFeedDayGoalBanner, refreshFeedDayGoalBanner } from './feed-day-goal.js';
import { closeStoredFeedPlanSheet } from './stored-feed-plan-card.js';
import { isBatchBudgeted } from '../../calcs/budget-batch-flag.js';
import { renderFeedPlanSection, refreshFeedPlanSection, renderFeedBudgetScreen } from './feed-budget.js';
import { renderFeedTypeList, openFeedTypeSheet, closeFeedTypeSheet, FEED_TYPE_SHEET_ONDEMAND_ATTR } from './feed-types-sheet.js';
import {
  openBatchDetails,
  closeBatchDetails,
  refreshOpenDetail,
  getDetailBatchId,
  setBatchListRenderer,
} from './batch-detail.js';
import {
  openBatchSheet,
  openBatchAdjustSheet,
  openBatchMoveSheet,
  closeBatchSheet,
  closeBatchMoveSheet,
  closeBatchAdjustSheet,
} from './batch-sheets.js';
import { feedUnitLabel } from '../../utils/feed-units.js';
import { renderSupplementLogSection } from './supplement-log.js';

export { farmWideActiveDmiKg } from './feed-day-goal.js';
export { buildFeedTypeRow, openFeedTypeSheet } from './feed-types-sheet.js';
export { renderFeedBudgetScreen };

/** Unsubscribe functions */
let unsubs = [];

/** Session toggle: include archived batches in the feed list. */
let showArchived = false;

/** By batch / By location (per device, gtho_feed_view; brief OI0311 §4.1). An object, not a `let`, so the module keeps one owner of its state. */
const viewState = { value: 'location' };

// ---------------------------------------------------------------------------
// Main render
// ---------------------------------------------------------------------------

export function renderFeedScreen(container) {
  // Per-device choice, read on each screen render (brief §4.1).
  viewState.value = readFeedView();
  unsubs.forEach(fn => fn());
  unsubs = [];
  // OI-0265 Ft1: drop an on-demand dialog wrapper so the screen's own is the only one.
  document.querySelectorAll(`#feed-type-sheet-wrap[${FEED_TYPE_SHEET_ONDEMAND_ATTR}]`).forEach(n => n.remove());
  closeStoredFeedPlanSheet();

  const operations = getAll('operations');
  if (!operations.length) {
    container.appendChild(el('h1', { className: 'screen-heading' }, [t('feed.title')]));
    container.appendChild(el('p', {}, [t('error.generic')]));
    return;
  }

  const operationId = operations[0].id;

  const screenEl = el('div', { 'data-testid': 'feed-screen' }, [
    el('h1', { className: 'screen-heading' }, [t('feed.title')]),

    // #507: desktop summary + link; phone keeps the plan card with an Open Feed Budget link.
    renderFeedPlanSection(),

    // Feed day goal banner (CP-26)
    renderFeedDayGoalBanner(),

    // Batches section
    el('div', { 'data-testid': 'feed-batches-section' }, [
      el('div', { className: 'screen-action-bar', style: { flexWrap: 'wrap', gap: '8px' } }, [
        el('h2', { className: 'settings-section-title', style: { marginBottom: '0' } }, [t('feed.batches')]),
        el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, [
          el('div', { 'data-testid': 'feed-view-toggle', role: 'group', 'aria-label': t('feed.viewToggle'), style: { display: 'flex', gap: '4px' } }, [
            ['batch', 'feed-view-by-batch', 'feed.viewByBatch'],
            ['location', 'feed-view-by-location', 'feed.viewByLocation'],
          ].map(([view, testId, key]) => el('button', {
            className: 'fp',
            'data-testid': testId,
            'data-view': view,
            onClick: () => {
              viewState.value = view;
              writeFeedView(view);
              renderBatchList(container, operationId);
            },
          }, [t(key)]))),
          el('button', {
            className: showArchived ? 'fp active' : 'fp',
            'data-testid': 'feed-show-archived',
            onClick: () => {
              showArchived = !showArchived;
              renderBatchList(container, operationId);
            },
          }, [showArchived ? t('feed.hideArchived') : t('feed.showArchived')]),
          el('button', {
            className: 'btn btn-green btn-sm',
            'data-testid': 'feed-add-batch-btn',
            onClick: () => openBatchSheet(null, operationId),
          }, [t('feed.addBatch')]),
        ]),
      ]),
      el('div', { 'data-testid': 'feed-batch-list' }),
    ]),

    // Feed types section
    el('div', { className: 'section-divider' }, [
      el('div', { className: 'screen-action-bar' }, [
        el('h2', { className: 'settings-section-title', style: { marginBottom: '0' } }, [t('feed.feedTypes')]),
        el('button', {
          className: 'btn btn-outline btn-sm',
          'data-testid': 'feed-add-type-btn',
          onClick: () => openFeedTypeSheet(null, operationId),
        }, [t('feed.addFeedType')]),
      ]),
      el('div', { 'data-testid': 'feed-type-list' }),
    ]),

    renderSupplementLogSection(operationId),

    // Feed type sheet
    el('div', { className: 'sheet-wrap', id: 'feed-type-sheet-wrap' }, [
      el('div', { className: 'sheet-backdrop', onClick: () => closeFeedTypeSheet() }),
      el('div', { className: 'sheet-panel', id: 'feed-type-sheet-panel' }),
    ]),

    // Batch sheet
    el('div', { className: 'sheet-wrap', id: 'batch-sheet-wrap' }, [
      el('div', { className: 'sheet-backdrop', onClick: () => closeBatchSheet() }),
      el('div', { className: 'sheet-panel', id: 'batch-sheet-panel' }),
    ]),

    // Batch adjustment sheet
    el('div', { className: 'sheet-wrap', id: 'batch-adjust-sheet-wrap', style: { zIndex: '210' } }, [
      el('div', { className: 'sheet-backdrop', onClick: () => closeBatchAdjustSheet() }),
      el('div', { className: 'sheet-panel', id: 'batch-adjust-sheet-panel' }),
    ]),

    el('div', { className: 'sheet-wrap', id: 'batch-detail-sheet-wrap', style: { zIndex: '220' } }, [
      el('div', { className: 'sheet-backdrop', onClick: () => closeBatchDetails() }),
      el('div', { className: 'sheet-panel', id: 'batch-detail-sheet-panel' }),
    ]),

    el('div', { className: 'sheet-wrap', id: 'batch-move-sheet-wrap', style: { zIndex: '230' } }, [
      el('div', { className: 'sheet-backdrop', onClick: () => closeBatchMoveSheet() }),
      el('div', { className: 'sheet-panel', id: 'batch-move-sheet-panel' }),
    ]),
  ]);

  container.appendChild(screenEl);
  renderBatchList(container, operationId);
  renderFeedTypeList(container);

  unsubs.push(subscribe('feedTypes', () => {
    renderFeedTypeList(container);
    refreshFeedDayGoalBanner(container);
  }));
  const refreshBatches = () => {
    renderBatchList(container, operationId);
    refreshOpenDetail(operationId);
  };
  unsubs.push(subscribe('batches', () => {
    refreshBatches();
    refreshFeedDayGoalBanner(container);
  }));
  unsubs.push(subscribe('batchAdjustments', () => {
    refreshBatches();
    refreshFeedDayGoalBanner(container);
  }));
  unsubs.push(subscribe('eventFeedEntries', () => {
    refreshBatches();
    refreshFeedDayGoalBanner(container);
  }));
  unsubs.push(subscribe('batchLocationBalances', refreshBatches));
  unsubs.push(subscribe('batchMoves', refreshBatches));
  unsubs.push(subscribe('locations', () => renderBatchList(container, operationId)));
  unsubs.push(subscribe('farmSettings', () => refreshFeedDayGoalBanner(container)));
  unsubs.push(subscribe('animals', () => refreshFeedDayGoalBanner(container)));
  unsubs.push(subscribe('animalWeightRecords', () => refreshFeedDayGoalBanner(container)));
  unsubs.push(subscribe('animalClasses', () => refreshFeedDayGoalBanner(container)));
  unsubs.push(subscribe('animalCalvingRecords', () => refreshFeedDayGoalBanner(container)));
  for (const key of ['events', 'eventFeedChecks', 'eventFeedCheckItems', 'eventGroupWindows', 'animalGroupMemberships']) {
    unsubs.push(subscribe(key, () => refreshFeedDayGoalBanner(container)));
  }
  const refreshPlan = () => refreshFeedPlanSection(container);
  for (const key of [
    'storedFeedPlans', 'storedFeedPlanRows', 'farmSettings', 'animals', 'animalWeightRecords',
    'animalClasses', 'animalCalvingRecords', 'events', 'eventFeedChecks', 'eventFeedCheckItems', 'eventGroupWindows',
    'animalGroupMemberships', 'eventFeedEntries', 'eventPaddockWindows', 'batches', 'feedTypes', 'locations',
    // #377 forecast: a recount (adjustment) or relocated stock changes staleness / the location check.
    'batchAdjustments', 'batchLocationBalances',
    // #377 slice 2b: last winter (prior-year comparison, by-month report).
    'historicalFeedings', 'historicalAnimalBasis',
    // #511: a farm change (including one pulled from another device) refreshes the plan slot.
    'userPreferences', 'farms',
  ]) {
    unsubs.push(subscribe(key, refreshPlan));
  }
  // #377 D8: adding or removing a plan moves the run-rate panel between the banner and the scorecard.
  unsubs.push(subscribe('storedFeedPlans', () => refreshFeedDayGoalBanner(container)));
  // #507: a desktop/phone crossover swaps the summary and the card, and may move the run-rate panel.
  const onResize = () => {
    refreshFeedPlanSection(container);
    refreshFeedDayGoalBanner(container);
  };
  globalThis.addEventListener('resize', onResize);
  unsubs.push(() => globalThis.removeEventListener('resize', onResize));
}

// Batch list (CP-25)
// ---------------------------------------------------------------------------

function syncArchivedPill(rootContainer) {
  const pill = rootContainer.querySelector('[data-testid="feed-show-archived"]');
  if (!pill) return;
  pill.className = showArchived ? 'fp active' : 'fp';
  pill.replaceChildren(document.createTextNode(
    showArchived ? t('feed.hideArchived') : t('feed.showArchived'),
  ));
}

function syncViewToggle(rootContainer) {
  for (const button of rootContainer.querySelectorAll('[data-testid="feed-view-toggle"] button')) {
    button.className = button.getAttribute('data-view') === viewState.value ? 'fp active' : 'fp';
  }
  // Show archived applies to By batch only; archived batches are not on-hand stock.
  const pill = rootContainer.querySelector('[data-testid="feed-show-archived"]');
  if (pill) pill.style.display = viewState.value === 'location' ? 'none' : '';
}

function renderBatchList(rootContainer, operationId) {
  const listEl = rootContainer.querySelector('[data-testid="feed-batch-list"]');
  if (!listEl) return;
  clear(listEl);
  syncArchivedPill(rootContainer);
  syncViewToggle(rootContainer);

  const allBatches = getAll('batches');
  const archivedCount = allBatches.filter(b => b.archived).length;
  const batches = showArchived ? allBatches : allBatches.filter(b => !b.archived);
  const feedTypes = getAll('feedTypes');
  const ftMap = {};
  for (const ft of feedTypes) ftMap[ft.id] = ft;

  if (!batches.length) {
    const emptyKey = !showArchived && archivedCount > 0
      ? 'feed.batchesEmptyWithArchived'
      : 'feed.batchesEmpty';
    const emptyText = emptyKey === 'feed.batchesEmptyWithArchived'
      ? t(emptyKey, { count: archivedCount })
      : t(emptyKey);
    listEl.appendChild(el('p', {
      className: 'form-hint',
      'data-testid': 'feed-batch-empty',
    }, [emptyText]));
    return;
  }

  // One read of balances and locations per render (§10), never per batch.
  const balances = getAll('batchLocationBalances');
  const locations = getAll('locations');
  if (viewState.value === 'location') {
    renderByLocation(listEl, { batches: allBatches, balances, locations, feedTypes, operationId });
    return;
  }
  const balancesByBatch = indexBalancesByBatch(balances);
  const locationsById = indexById(locations);

  for (const batch of batches) {
    const ft = ftMap[batch.feedTypeId];
    const ftName = ft ? ft.name : '';
    const pct = batch.quantity > 0 ? (batch.remaining / batch.quantity) * 100 : 0;
    const progressClass = pct > 50 ? 'progress-green' : pct > 20 ? 'progress-amber' : 'progress-red';

    const places = batchPlaceLines(batch.id, balancesByBatch, locationsById);
    const placeChildren = places.noLocation
      ? [t('feed.noLocation')]
      : places.lines.length === 1
        ? [places.lines[0].name]
        : places.lines.map(line => el('div', { 'data-testid': `feed-batch-location-${batch.id}-${line.locationId}` }, [
          `${line.name} · ${countLabel(line.quantity, batch.unit)}`,
        ]));
    listEl.appendChild(el('div', {
      className: 'card batch-card',
      'data-testid': `feed-batch-${batch.id}`,
      onClick: () => openBatchDetails(batch.id, operationId),
    }, [
      el('div', { className: 'batch-card-head' }, [
        el('div', {}, [
          el('div', { className: 'batch-card-name' }, [
            batch.name,
            // #377 Bf1: a batch left out of the stored-feed budget (only once 055 is released).
            !isBatchBudgeted(batch) ? el('span', { className: 'form-hint', 'data-testid': `feed-batch-not-budgeted-${batch.id}` }, [` · ${t('feed.batchNotBudgeted')}`]) : null,
          ]),
          el('div', { className: 'batch-card-detail' }, [
            [ftName, `${batch.remaining}/${batch.quantity} ${feedUnitLabel(batch.unit, batch.quantity)}`].filter(Boolean).join(' · '),
          ]),
          el('div', {
            className: 'batch-card-detail',
            'data-testid': `feed-batch-locations-${batch.id}`,
          }, placeChildren),
        ]),
        el('span', { className: 'form-hint' }, [
          `${Math.round(pct)}%`,
        ]),
      ]),
      el('div', { className: 'progress-bar' }, [
        el('div', {
          className: `progress-fill ${progressClass}`,
          style: { width: `${Math.max(pct, 0)}%` },
        }),
      ]),
      el('div', { className: 'batch-card-actions' }, [
        el('button', {
          className: 'btn btn-outline btn-xs',
          'data-testid': `feed-batch-details-${batch.id}`,
          onClick: (e) => {
            e.stopPropagation();
            openBatchDetails(batch.id, operationId);
          },
        }, [t('feed.details')]),
        el('button', {
          className: 'btn btn-outline btn-xs',
          'data-testid': `feed-batch-edit-${batch.id}`,
          onClick: (e) => {
            e.stopPropagation();
            openBatchSheet(batch, operationId);
          },
        }, [t('action.edit')]),
        // #594 / OI-0290: Move on every non-archived card, before Adjust.
        // #604: card id is distinct from the Details sheet's feed-batch-move-<id>.
        batch.archived ? null : el('button', {
          className: 'btn btn-outline btn-xs',
          'data-testid': `feed-batch-card-move-${batch.id}`,
          onClick: (e) => {
            e.stopPropagation();
            openBatchMoveSheet(batch, operationId);
          },
        }, [t('feed.move')]),
        el('button', {
          className: 'btn btn-outline btn-xs',
          'data-testid': `feed-batch-adjust-${batch.id}`,
          onClick: (e) => {
            e.stopPropagation();
            openBatchAdjustSheet(batch, operationId);
          },
        }, [t('feed.adjustBatch')]),
        batch.archived
          ? el('button', {
            className: 'btn btn-outline btn-xs',
            'data-testid': `feed-batch-restore-${batch.id}`,
            onClick: (e) => {
              e.stopPropagation();
              update('batches', batch.id, { archived: false },
                BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
            },
          }, [t('action.restore')])
          : el('button', {
            className: 'btn btn-outline btn-xs',
            'data-testid': `feed-batch-archive-${batch.id}`,
            onClick: (e) => {
              e.stopPropagation();
              if (window.confirm(t('feed.confirmArchiveBatch'))) {
                update('batches', batch.id, { archived: true },
                  BatchEntity.validate, BatchEntity.toSupabaseShape, 'batches');
              }
            },
          }, [t('action.archive')]),
        ...(isCertificationCaptureReleased() ? [] : [el('button', {
          className: 'btn btn-outline btn-xs',
          'data-testid': `feed-batch-delete-${batch.id}`,
          onClick: (e) => {
            e.stopPropagation();
            if (window.confirm(t('feed.confirmDeleteBatch'))) {
              if (getDetailBatchId() === batch.id) closeBatchDetails();
              deleteBatchWithLocations(batch.id);
            }
          },
        }, [t('action.delete')])]),
      ]),
    ]));
  }
}

// By location view (brief OI0311 §4.3 to §4.5).
function renderByLocation(listEl, { batches, balances, locations, feedTypes, operationId }) {
  const sections = groupFeedByLocation({ batches, balances, locations, feedTypes });
  if (!sections.length) {
    listEl.appendChild(el('p', { className: 'form-hint', 'data-testid': 'feed-locations-empty' }, [t('feed.locationsEmpty')]));
    return;
  }
  for (const section of sections) {
    const locKey = section.locationId || 'none';
    const count = section.rows.length;
    const card = el('div', { className: 'card', 'data-testid': section.locationId ? `feed-loc-${section.locationId}` : 'feed-loc-none' }, [
      el('div', { className: 'batch-card-head' }, [
        el('div', { className: 'batch-card-name' }, [section.locationId ? section.name : t('feed.noLocation')]),
        el('span', { className: 'form-hint' }, [count === 1 ? t('feed.locationBatchCountOne') : t('feed.locationBatchCountMany', { count })]),
      ]),
    ]);
    for (const row of section.rows) {
      const { batch } = row;
      const detail = [row.feedTypeName, countLabel(row.quantity, batch.unit)].filter(Boolean).join(' · ');
      card.appendChild(el('div', {
        className: 'batch-card-detail',
        'data-testid': `feed-loc-row-${locKey}-${batch.id}`,
        style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', padding: '6px 0', borderTop: '0.5px solid var(--border)', cursor: 'pointer' },
        onClick: () => openBatchDetails(batch.id, operationId),
      }, [
        el('div', {}, [
          el('div', { style: { fontWeight: '600', color: 'var(--text)' } }, [batch.name]),
          el('div', {}, [detail]),
          row.alsoElsewhere ? el('div', { className: 'form-hint' }, [t('feed.ofTotal', { total: batch.remaining })]) : null,
        ]),
        el('div', { style: { display: 'flex', gap: '6px' } }, [
          el('button', {
            className: 'btn btn-outline btn-xs',
            'data-testid': `feed-loc-move-${locKey}-${batch.id}`,
            onClick: (e) => {
              e.stopPropagation();
              openBatchMoveSheet(batch, operationId, { fromLocationId: section.locationId });
            },
          }, [t('feed.move')]),
          el('button', {
            className: 'btn btn-outline btn-xs',
            'data-testid': `feed-loc-adjust-${locKey}-${batch.id}`,
            onClick: (e) => {
              e.stopPropagation();
              openBatchAdjustSheet(batch, operationId, null, { placeLocationId: section.locationId });
            },
          }, [t('feed.adjustBatch')]),
        ]),
      ]));
    }
    listEl.appendChild(card);
  }
}

setBatchListRenderer(renderBatchList);
