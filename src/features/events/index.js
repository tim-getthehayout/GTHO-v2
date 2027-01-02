/** @file Events screen — CP-17, CP-54. Orchestrates calendar/list view + mobile fallback. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet } from '../../ui/sheet.js';
import { navigate } from '../../ui/router.js';
import { getAll, getById, add, subscribe, getVisibleEvents, getActiveFarmId } from '../../data/store.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { display, convert } from '../../utils/units.js';
import { daysBetweenInclusive, getLocalTodayStr } from '../../utils/date-utils.js';
import * as EventEntity from '../../entities/event.js';
import * as GroupWindowEntity from '../../entities/event-group-window.js';
import * as ObservationEntity from '../../entities/paddock-observation.js';
import { openMoveWizard } from './move-wizard.js';
import { openSubmoveOpenSheet, openSubmoveCloseSheet, openAdvanceStripSheet } from './submove.js';
import { openGroupAddSheet, openGroupRemoveSheet } from './group-windows.js';
import { openCloseEventSheet } from './close.js';
import { openLocationMapPicker } from '../map/picker.js';
import { openPaddockWindows, openLocationNames } from './open-cohort.js';
import { windowBoundaryIso } from '../../calcs/primitives/observation-timestamp.js';
import {
  isNoPasturePw, renderStoredFeedOnlyCheckbox, renderConfinementReasonFields,
  shouldOfferConfinementCapture, confinementCaptureVisible,
} from './no-pasture.js';
import { paddockFacts } from '../map/paddock-facts.js';
import { openDeliverFeedSheet } from '../feed/delivery.js';
import { openFeedCheckSheet } from '../feed/check.js';
import { readStateFromUrl, getCalendarState } from './calendar-state.js';
import { renderCalendarGrid, teardownScrollSurface } from './rotation-calendar/calendar-grid.js';
import { getEventStart, getEventStartDate } from './event-start.js';
import { eventDisplayName } from './window-integrity.js';

/** Unsubscribe functions */
let unsubs = [];

/** OI-0266: the mounted calendar container and the hashchange "leave" listener. */
let mountedCalendar = null;
let leaveListener = null;

/**
 * OI-0266: release the calendar's ResizeObserver and key handler when the
 * Events screen is left (or re-rendered). Store subscriptions are untouched.
 */
export function unmountEventsCalendar() {
  if (mountedCalendar) teardownScrollSurface(mountedCalendar);
  mountedCalendar = null;
  if (leaveListener) {
    window.removeEventListener('hashchange', leaveListener);
    leaveListener = null;
  }
}

/**
 * Create a paddock observation record.
 * @param {string} operationId
 * @param {string} locationId
 * @param {'open'|'close'} type
 * @param {string} sourceId - The paddock window ID
 * @param {string} observedAt - ISO timestamp
 * @param {object} [fields] - Optional observation data fields
 * @param {number} [fields.forageHeightCm]
 * @param {number} [fields.forageCoverPct]
 * @param {number} [fields.residualHeightCm]
 * @param {number} [fields.recoveryMinDays]
 * @param {number} [fields.recoveryMaxDays]
 */
export function createObservation(operationId, locationId, type, sourceId, observedAt, fields = {}) {
  const safeFields = { ...(fields || {}) };
  delete safeFields.observedAt;
  const obs = ObservationEntity.create({
    ...safeFields,
    operationId,
    locationId,
    type,
    source: 'event',
    sourceId,
    observedAt,
  });
  add('paddockObservations', obs, ObservationEntity.validate,
    ObservationEntity.toSupabaseShape, 'paddock_observations');
}

// ---------------------------------------------------------------------------
// Main render
// ---------------------------------------------------------------------------

/** OI-0265 Lg1: store keys that re-render the List view (legacy locations/index.js set). */
export const LIST_RERENDER_KEYS = ['locations', 'paddockObservations', 'soilTests', 'forageTypes', 'feedTypes'];

export function renderEventsScreen(container) {
  unsubs.forEach(fn => fn());
  unsubs = [];
  unmountEventsCalendar();
  clear(container);

  const operations = getAll('operations');
  const farms = getAll('farms');
  if (!operations.length || !farms.length) {
    container.appendChild(el('h1', { className: 'screen-heading' }, [t('event.title')]));
    container.appendChild(el('p', {}, [t('error.generic')]));
    return;
  }

  // Read calendar state from URL (deep-link support)
  readStateFromUrl();

  // Combined Locations + rotation management surface on Mac and phone (P1).
  // Calendar | List toggles inside the grid: List = same rows + metrics, no timeline.
  const screenEl = el('div', { className: 'events-screen', 'data-testid': 'events-screen' });

  const calendarContainer = el('div', { className: 'calendar-container', 'data-testid': 'calendar-container' });
  renderCalendarGrid(calendarContainer);
  mountedCalendar = calendarContainer;
  screenEl.appendChild(calendarContainer);

  // Sheet wrappers (needed by both views for event management actions)
  const sheetsContainer = el('div', { className: 'events-sheets' }, [
    // Create event sheet
    renderCreateEventSheetMarkup(),

    // Sub-move open sheet (z-index 210)
    el('div', { className: 'sheet-wrap', id: 'submove-open-sheet-wrap', style: { zIndex: '210' } }, [
      el('div', { className: 'sheet-backdrop', onClick: () => submoveOpenSheetRef && submoveOpenSheetRef.close() }),
      el('div', { className: 'sheet-panel', id: 'submove-open-sheet-panel' }),
    ]),

    // Sub-move close sheet (z-index 210)
    el('div', { className: 'sheet-wrap', id: 'submove-close-sheet-wrap', style: { zIndex: '210' } }, [
      el('div', { className: 'sheet-backdrop', onClick: () => submoveCloseSheetRef && submoveCloseSheetRef.close() }),
      el('div', { className: 'sheet-panel', id: 'submove-close-sheet-panel' }),
    ]),

    // Group add sheet (z-index 210)
    el('div', { className: 'sheet-wrap', id: 'group-add-sheet-wrap', style: { zIndex: '210' } }, [
      el('div', { className: 'sheet-backdrop', onClick: () => groupAddSheetRef && groupAddSheetRef.close() }),
      el('div', { className: 'sheet-panel', id: 'group-add-sheet-panel' }),
    ]),

    // Group remove sheet (z-index 210)
    el('div', { className: 'sheet-wrap', id: 'group-remove-sheet-wrap', style: { zIndex: '210' } }, [
      el('div', { className: 'sheet-backdrop', onClick: () => groupRemoveSheetRef && groupRemoveSheetRef.close() }),
      el('div', { className: 'sheet-panel', id: 'group-remove-sheet-panel' }),
    ]),

    // Move wizard sheet (z-index 210)
    el('div', { className: 'sheet-wrap', id: 'move-wizard-sheet-wrap', style: { zIndex: '210' } }, [
      el('div', { className: 'sheet-backdrop', onClick: () => moveWizardSheetRef && moveWizardSheetRef.close() }),
      el('div', { className: 'sheet-panel', id: 'move-wizard-sheet-panel' }),
    ]),

    // Close event sheet (z-index 210)
    el('div', { className: 'sheet-wrap', id: 'close-event-sheet-wrap', style: { zIndex: '210' } }, [
      el('div', { className: 'sheet-backdrop', onClick: () => closeEventSheetRef && closeEventSheetRef.close() }),
      el('div', { className: 'sheet-panel', id: 'close-event-sheet-panel' }),
    ]),

    // Advance strip sheet (z-index 210)
    el('div', { className: 'sheet-wrap', id: 'advance-strip-sheet-wrap', style: { zIndex: '210' } }, [
      el('div', { className: 'sheet-backdrop', onClick: () => advanceStripSheetRef && advanceStripSheetRef.close() }),
      el('div', { className: 'sheet-panel', id: 'advance-strip-sheet-panel' }),
    ]),

    // Deliver feed sheet (z-index 210)
    el('div', { className: 'sheet-wrap', id: 'deliver-feed-sheet-wrap', style: { zIndex: '210' } }, [
      el('div', { className: 'sheet-backdrop', onClick: () => deliverFeedSheetRef && deliverFeedSheetRef.close() }),
      el('div', { className: 'sheet-panel', id: 'deliver-feed-sheet-panel' }),
    ]),

    // Feed check sheet (z-index 210)
    el('div', { className: 'sheet-wrap', id: 'feed-check-sheet-wrap', style: { zIndex: '210' } }, [
      el('div', { className: 'sheet-backdrop', onClick: () => feedCheckSheetRef && feedCheckSheetRef.close() }),
      el('div', { className: 'sheet-panel', id: 'feed-check-sheet-panel' }),
    ]),
  ]);

  screenEl.appendChild(sheetsContainer);
  container.appendChild(screenEl);

  // OI-0269: this render's own subscriptions. Released when the screen element
  // is gone (another route took the app container), so a store change on another
  // screen never repaints Events over it. Only THIS render's list is released.
  const myUnsubs = [];
  unsubs = myUnsubs;
  const releaseMine = () => {
    myUnsubs.splice(0).forEach(fn => fn());
    if (unsubs === myUnsubs) unsubs = [];
  };
  const leftScreen = () => {
    if (screenEl.isConnected) return false;
    releaseMine();
    return true;
  };

  // OI-0266: the router clears the app container on hashchange before this
  // listener runs; once this screen is gone, release the calendar's observers
  // and (OI-0269) the store subscriptions.
  leaveListener = () => {
    if (!screenEl.isConnected) {
      unmountEventsCalendar();
      releaseMine();
    }
  };
  window.addEventListener('hashchange', leaveListener);

  // Remount when events change so list/calendar metrics stay current.
  myUnsubs.push(subscribe('events', () => {
    if (leftScreen()) return; // OI-0269 guard
    renderEventsScreen(container);
  }));
  // OI-0265 Lg1: the List view re-renders on the legacy Locations screen's set so a
  // location saved from List "+ Add" (incl. crop / confinement / storage) shows at once.
  const rerenderList = () => {
    if (leftScreen()) return; // OI-0269 guard
    if (getCalendarState().view === 'list') renderCalendarGrid(calendarContainer);
  };
  for (const key of LIST_RERENDER_KEYS) myUnsubs.push(subscribe(key, rerenderList));
}

// Backdrop sheet refs — lazily resolved so each sub-module owns its own Sheet instance.
// These are only used by the backdrop onClick handlers above; the sub-modules create
// and manage the Sheet objects themselves.
const submoveOpenSheetRef   = { close: () => document.getElementById('submove-open-sheet-wrap')?.classList.remove('open') };
const submoveCloseSheetRef  = { close: () => document.getElementById('submove-close-sheet-wrap')?.classList.remove('open') };
const groupAddSheetRef      = { close: () => document.getElementById('group-add-sheet-wrap')?.classList.remove('open') };
const groupRemoveSheetRef   = { close: () => document.getElementById('group-remove-sheet-wrap')?.classList.remove('open') };
const moveWizardSheetRef    = { close: () => document.getElementById('move-wizard-sheet-wrap')?.classList.remove('open') };
const closeEventSheetRef    = { close: () => document.getElementById('close-event-sheet-wrap')?.classList.remove('open') };
const advanceStripSheetRef  = { close: () => document.getElementById('advance-strip-sheet-wrap')?.classList.remove('open') };
const deliverFeedSheetRef   = { close: () => document.getElementById('deliver-feed-sheet-wrap')?.classList.remove('open') };
const feedCheckSheetRef     = { close: () => document.getElementById('feed-check-sheet-wrap')?.classList.remove('open') };

// ---------------------------------------------------------------------------
// Event list
// ---------------------------------------------------------------------------

function renderEventList(rootContainer) { // eslint-disable-line no-unused-vars
  const listEl = rootContainer.querySelector('[data-testid="events-list"]');
  if (!listEl) return;
  clear(listEl);

  const events = getVisibleEvents();

  if (!events.length) {
    listEl.appendChild(el('p', { className: 'form-hint', 'data-testid': 'events-empty' }, [t('event.empty')]));
    return;
  }

  // Sort: active first (dateOut null), then by derived start descending
  const startByEvt = new Map(events.map(e => [e.id, getEventStartDate(e.id) || '']));
  const sorted = [...events].sort((a, b) => {
    const aActive = !a.dateOut;
    const bActive = !b.dateOut;
    if (aActive !== bActive) return aActive ? -1 : 1;
    return (startByEvt.get(b.id) || '').localeCompare(startByEvt.get(a.id) || '');
  });

  const operations = getAll('operations');
  const operationId = operations[0]?.id;

  const list = el('div', { className: 'event-list' });
  for (const evt of sorted) {
    list.appendChild(renderEventCard(evt, operationId));
  }
  listEl.appendChild(list);
}

function renderEventCard(evt, operationId) {
  const isActive = !evt.dateOut;
  const paddockWindows = getAll('eventPaddockWindows').filter(w => w.eventId === evt.id);
  const groupWindows = getAll('eventGroupWindows').filter(w => w.eventId === evt.id);
  const unitSys = getUnitSystem();

  const sortedPW = [...paddockWindows].sort((a, b) => (a.dateOpened || '').localeCompare(b.dateOpened || ''));
  const openNames = openLocationNames(evt.id);
  const titleNames = openNames.length ? openNames : openLocationNames(evt.id, { includeClosed: true });
  const titleText = titleNames.length ? titleNames.join(', ') : eventDisplayName(evt.id);

  // Day count
  const todayStr = getLocalTodayStr();
  const endDate = evt.dateOut || todayStr;
  const start = getEventStart(evt.id);
  const dayCount = start?.date ? daysBetweenInclusive(start.date, endDate) : 0;

  return el('div', {
    className: 'card event-card',
    'data-testid': `events-card-${evt.id}`,
  }, [
    // Header
    el('div', { className: 'event-card-header' }, [
      el('div', {}, [
        el('div', { className: 'event-card-title' }, [
          titleText,
          ...(!getActiveFarmId() ? [renderFarmChip(evt.farmId)] : []),
        ]),
        el('div', { className: 'event-card-date' }, [
          (start?.date || '') + (start?.time ? ` ${start.time}` : ''),
        ]),
      ]),
      el('div', { style: { display: 'flex', alignItems: 'center', gap: 'var(--space-3)' } }, [
        el('span', { className: 'form-hint' }, [t('event.daysOn', { days: dayCount })]),
        el('span', {
          className: `badge ${isActive ? 'badge-green' : 'badge-amber'}`,
          'data-testid': `events-status-${evt.id}`,
        }, [isActive ? t('event.status.active') : t('event.status.closed')]),
      ]),
    ]),

    // Cross-farm markers (GH-5)
    ...renderCrossFarmMarkers(evt),

    // Body
    el('div', { className: 'event-card-body' }, [
      // Paddock windows section
      paddockWindows.length ? renderPaddockWindowsSection(sortedPW, isActive, evt, operationId) : null,

      // Group windows section
      groupWindows.length ? renderGroupWindowsSection(groupWindows, unitSys, isActive, evt, operationId) : null,

      // Action buttons for active events
      isActive ? el('div', { className: 'event-card-section' }, [
        el('div', { className: 'btn-row' }, [
          el('button', {
            className: 'btn btn-green btn-sm',
            'data-testid': `events-move-btn-${evt.id}`,
            onClick: () => openMoveWizard(evt, operationId, evt.farmId),
          }, [t('event.moveWizard')]),
          // Advance Strip button — visible when event has open strip graze window
          ...(paddockWindows.some(w => w.isStripGraze && !w.dateClosed) ? [
            el('button', {
              className: 'btn btn-outline btn-sm',
              'data-testid': `events-advance-strip-btn-${evt.id}`,
              onClick: () => openAdvanceStripSheet(evt, operationId),
            }, [t('event.advanceStrip')]),
          ] : []),
          el('button', {
            className: 'btn btn-outline btn-sm',
            'data-testid': `events-submove-btn-${evt.id}`,
            onClick: () => openSubmoveOpenSheet(evt, operationId),
          }, [t('event.subMove')]),
          el('button', {
            className: 'btn btn-outline btn-sm',
            'data-testid': `events-add-group-btn-${evt.id}`,
            onClick: () => openGroupAddSheet(evt, operationId),
          }, [t('event.addGroupTitle')]),
          el('button', {
            className: 'btn btn-outline btn-sm',
            'data-testid': `events-deliver-feed-btn-${evt.id}`,
            onClick: () => openDeliverFeedSheet(evt, operationId),
          }, [t('feed.deliverFeed')]),
          el('button', {
            className: 'btn btn-outline btn-sm',
            'data-testid': `events-feed-check-btn-${evt.id}`,
            onClick: () => openFeedCheckSheet(evt, operationId),
          }, [t('feed.feedCheck')]),
        ]),
        el('div', { className: 'btn-row', style: { marginTop: 'var(--space-2)' } }, [
          el('button', {
            className: 'btn btn-red btn-sm',
            'data-testid': `events-close-event-btn-${evt.id}`,
            onClick: () => openCloseEventSheet(evt, operationId),
          }, [t('event.closeEvent')]),
        ]),
      ]) : null,

      // Feed/metrics placeholders
      el('div', { className: 'event-card-section' }, [
        el('div', { className: 'form-hint', style: { fontStyle: 'italic' } }, [t('event.metricsPlaceholder')]),
      ]),
    ].filter(Boolean)),
  ]);
}

function renderFarmChip(farmId) {
  const farm = getById('farms', farmId);
  return el('span', { className: 'farm-chip' }, [farm?.name || '']);
}

/**
 * Render cross-farm move markers on event cards (GH-5).
 * "← Moved from {farm}" when sourceEventId links to a different farm.
 * "→ Moved to {farm}" when another event's sourceEventId points here from a different farm.
 */
function renderCrossFarmMarkers(evt) {
  const markers = [];
  const farms = getAll('farms');
  const farmMap = new Map(farms.map(f => [f.id, f.name]));

  // Incoming: this event has sourceEventId from a different farm
  if (evt.sourceEventId) {
    const sourceEvt = getById('events', evt.sourceEventId);
    if (sourceEvt && sourceEvt.farmId !== evt.farmId) {
      const srcFarmName = farmMap.get(sourceEvt.farmId) || '?';
      markers.push(el('div', {
        className: 'cross-farm-marker',
        'data-testid': `cross-farm-from-${evt.id}`,
        style: { cursor: 'pointer' },
        onClick: () => navigate(`#/events`),
      }, [`\u2190 Moved from ${srcFarmName}`]));
    }
  }

  // Outgoing: another event's sourceEventId points to this event from a different farm
  const destEvents = getAll('events').filter(e => e.sourceEventId === evt.id && e.farmId !== evt.farmId);
  for (const dest of destEvents) {
    const destFarmName = farmMap.get(dest.farmId) || '?';
    markers.push(el('div', {
      className: 'cross-farm-marker',
      'data-testid': `cross-farm-to-${evt.id}`,
      style: { cursor: 'pointer' },
      onClick: () => navigate(`#/events`),
    }, [`\u2192 Moved to ${destFarmName}`]));
  }

  return markers;
}

function renderPaddockWindowsSection(windows, eventIsActive, evt, operationId) {
  // Group strip windows by stripGroupId for progress bar rendering
  const stripGroups = new Map();
  for (const w of windows) {
    if (w.isStripGraze && w.stripGroupId) {
      if (!stripGroups.has(w.stripGroupId)) stripGroups.set(w.stripGroupId, []);
      stripGroups.get(w.stripGroupId).push(w);
    }
  }

  const children = [
    el('div', { className: 'event-card-section-title' }, [t('event.paddockWindows')]),
  ];

  // Render strip progress bars (§3.15)
  for (const [groupId, strips] of stripGroups) {
    const sorted = [...strips].sort((a, b) => (a.dateOpened || '').localeCompare(b.dateOpened || ''));
    const loc = getById('locations', sorted[0].locationId);
    const locName = loc ? loc.name : '';
    const totalStrips = sorted[0].areaPct > 0 ? Math.round(100 / sorted[0].areaPct) : sorted.length;
    const completedCount = sorted.filter(s => s.dateClosed).length;
    const currentIdx = sorted.findIndex(s => !s.dateClosed);

    children.push(el('div', {
      className: 'strip-progress',
      'data-testid': `strip-progress-${groupId}`,
    }, [
      el('div', { className: 'strip-progress-label' }, [
        `Strip ${currentIdx >= 0 ? currentIdx + 1 : completedCount} of ${totalStrips}${locName ? ` — ${locName}` : ''}`,
      ]),
      el('div', { className: 'strip-progress-bars' },
        Array.from({ length: totalStrips }, (_, i) => {
          let state;
          if (i < completedCount) state = 'completed';
          else if (i === currentIdx) state = 'active';
          else state = 'upcoming';
          const pct = sorted[i]?.areaPct ?? sorted[0]?.areaPct ?? (100 / totalStrips);
          return el('div', {
            className: `strip-bar strip-${state}`,
            style: { width: `${pct}%` },
            'data-testid': `strip-bar-${groupId}-${i}`,
          });
        })
      ),
    ]));
  }

  // Render individual window rows
  for (const w of windows) {
    const loc = getById('locations', w.locationId);
    const locName = loc?.name || t('event.anotherPaddock');
    const isOpen = !w.dateClosed;

    const rightSide = [];
    rightSide.push(el('span', {
      className: `badge ${isOpen ? 'badge-green' : 'badge-amber'}`,
    }, [isOpen ? t('event.windowOpen') : t('event.windowClosed')]));

    // Every open window can close on its own. A cohort is a label, not an anchor.
    if (eventIsActive && isOpen) {
      rightSide.push(el('button', {
        className: 'btn btn-outline btn-xs',
        'data-testid': `events-close-window-${w.id}`,
        style: { marginLeft: 'var(--space-2)' },
        onClick: () => openSubmoveCloseSheet(w, operationId),
      }, [t('event.closeWindow')]));
    }

    children.push(el('div', {
      className: 'window-row',
      'data-testid': `events-paddock-window-${w.id}`,
    }, [
      el('div', {}, [
        el('span', { className: 'window-name' }, [
          locName,
          w.isStripGraze && w.areaPct < 100 ? ` (${w.areaPct}%)` : '',
        ]),
        el('div', { className: 'window-detail' }, [
          w.dateOpened + (w.dateClosed ? ` — ${w.dateClosed}` : ''),
        ]),
      ]),
      el('div', { style: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)' } }, rightSide),
    ]));
  }

  return el('div', { className: 'event-card-section' }, children);
}

function renderGroupWindowsSection(windows, unitSys, eventIsActive, _evt, _operationId) {
  return el('div', { className: 'event-card-section' }, [
    el('div', { className: 'event-card-section-title' }, [t('event.groupWindows')]),
    ...windows.map(w => {
      const group = getById('groups', w.groupId);
      const groupName = group?.name || t('event.unnamedGroup');
      const isOpen = !w.dateLeft;

      const rightSide = [];
      rightSide.push(el('span', {
        className: `badge ${isOpen ? 'badge-green' : 'badge-amber'}`,
      }, [isOpen ? t('event.windowOpen') : t('event.windowClosed')]));

      if (eventIsActive && isOpen) {
        rightSide.push(el('button', {
          className: 'btn btn-outline btn-xs',
          'data-testid': `events-remove-group-${w.id}`,
          style: { marginLeft: 'var(--space-2)' },
          onClick: () => openGroupRemoveSheet(w),
        }, [t('action.close')]));
      }

      return el('div', {
        className: 'window-row',
        'data-testid': `events-group-window-${w.id}`,
      }, [
        el('div', {}, [
          el('span', { className: 'window-name' }, [groupName]),
          el('div', { className: 'window-detail' }, [
            `${w.headCount} head · ${display(w.avgWeightKg, 'weight', unitSys, 0)} avg`,
          ]),
        ]),
        el('div', { style: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)' } }, rightSide),
      ]);
    }),
  ]);
}

// ---------------------------------------------------------------------------
// Create event sheet
// ---------------------------------------------------------------------------

let createEventSheet = null;

function renderCreateEventSheetMarkup() {
  return el('div', { className: 'sheet-wrap', id: 'create-event-sheet-wrap' }, [
    el('div', {
      className: 'sheet-backdrop',
      onClick: () => createEventSheet && createEventSheet.close(),
    }),
    el('div', { className: 'sheet-panel', id: 'create-event-sheet-panel' }),
  ]);
}

function openCreateEventSheet(operationId, farmId) { // eslint-disable-line no-unused-vars
  if (!createEventSheet) {
    createEventSheet = new Sheet('create-event-sheet-wrap');
  }

  const panel = document.getElementById('create-event-sheet-panel');
  if (!panel) return;
  clear(panel);

  const locations = getAll('locations').filter(l => !l.archived);
  const groups = getAll('groups').filter(g => !g.archivedAt);
  const unitSys = getUnitSystem();

  panel.appendChild(el('h2', { className: 'wizard-step-title' }, [t('event.createEvent')]));

  if (!locations.length) {
    panel.appendChild(el('p', { className: 'form-hint' }, [t('event.noLocations')]));
    return;
  }

  if (!groups.length) {
    panel.appendChild(el('p', { className: 'form-hint' }, [t('event.noGroups')]));
    return;
  }

  const todayStr = getLocalTodayStr();
  const inputs = {};
  const selection = { locationId: null, locationIds: [], groupId: null };

  // Date
  panel.appendChild(el('label', { className: 'form-label' }, [t('event.dateIn')]));
  inputs.dateIn = el('input', {
    type: 'date',
    className: 'auth-input',
    value: todayStr,
    'data-testid': 'create-event-date',
  });
  panel.appendChild(inputs.dateIn);

  // Time
  panel.appendChild(el('label', { className: 'form-label' }, [t('event.timeIn')]));
  inputs.timeIn = el('input', {
    type: 'time',
    className: 'auth-input',
    value: '',
    'data-testid': 'create-event-time',
  });
  panel.appendChild(inputs.timeIn);

  // Location picker
  panel.appendChild(el('label', { className: 'form-label' }, [t('event.selectLocation')]));
  const locPickerEl = el('div', { 'data-testid': 'create-event-location-picker' });
  let confinementFields = null;
  function syncCreateConfinement() {
    if (!confinementFields) return;
    const ids = selection.locationIds.length ? selection.locationIds : (selection.locationId ? [selection.locationId] : []);
    confinementFields.setVisible(confinementCaptureVisible(storedFeedOnly.isChecked(), ids, null));
  }
  renderLocationPicker(locPickerEl, locations, selection, { multi: true, onSelect: syncCreateConfinement });
  panel.appendChild(locPickerEl);

  // OI-0256 Lv1: 100% stored feed (bale grazing) on create
  const storedFeedOnly = renderStoredFeedOnlyCheckbox({
    checked: false,
    testId: 'create-event-no-pasture',
    onChange: syncCreateConfinement,
  });
  panel.appendChild(storedFeedOnly.container);
  inputs.noPasture = storedFeedOnly;
  if (shouldOfferConfinementCapture(operationId, null)) {
    confinementFields = renderConfinementReasonFields({ visible: false, testIdPrefix: 'create-event' });
    panel.appendChild(confinementFields.container);
    inputs.confinementFields = confinementFields;
  }

  // Group picker
  panel.appendChild(el('label', { className: 'form-label' }, [t('event.selectGroup')]));
  const groupPickerEl = el('div', { 'data-testid': 'create-event-group-picker' });
  renderGroupPicker(groupPickerEl, groups, selection, unitSys);
  panel.appendChild(groupPickerEl);

  // Head count (editable snapshot)
  panel.appendChild(el('label', { className: 'form-label' }, [t('event.headCount')]));
  inputs.headCount = el('input', {
    type: 'number',
    className: 'auth-input settings-input',
    value: '',
    'data-testid': 'create-event-head-count',
  });
  panel.appendChild(inputs.headCount);

  // Avg weight (editable snapshot)
  const weightLabel = `${t('event.avgWeight')} (${unitSys === 'imperial' ? 'lbs' : 'kg'})`;
  panel.appendChild(el('label', { className: 'form-label' }, [weightLabel]));
  inputs.avgWeight = el('input', {
    type: 'number',
    className: 'auth-input settings-input',
    value: '',
    'data-testid': 'create-event-avg-weight',
  });
  panel.appendChild(inputs.avgWeight);

  // Notes
  panel.appendChild(el('label', { className: 'form-label' }, [t('event.notes')]));
  inputs.notes = el('textarea', {
    className: 'auth-input',
    value: '',
    'data-testid': 'create-event-notes',
    style: { minHeight: '50px', resize: 'vertical' },
  });
  panel.appendChild(inputs.notes);

  // Status
  const statusEl = el('div', { className: 'auth-error', 'data-testid': 'create-event-status' });
  panel.appendChild(statusEl);

  // Actions
  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: 'var(--space-5)' } }, [
    el('button', {
      className: 'btn btn-green',
      'data-testid': 'create-event-save',
      onClick: () => saveEvent(selection, inputs, operationId, farmId, unitSys, statusEl),
    }, [t('action.save')]),
    el('button', {
      className: 'btn btn-outline',
      'data-testid': 'create-event-cancel',
      onClick: () => createEventSheet.close(),
    }, [t('action.cancel')]),
  ]));

  createEventSheet.open();
}

// ---------------------------------------------------------------------------
// Location picker with sections
// ---------------------------------------------------------------------------

function openEventLabel(locationId) {
  const w = getAll('eventPaddockWindows').find((pw) => pw.locationId === locationId && !pw.dateClosed);
  if (!w) return '';
  const names = getAll('eventGroupWindows')
    .filter((gw) => gw.eventId === w.eventId && !gw.dateLeft)
    .map((gw) => getById('groups', gw.groupId)?.name)
    .filter(Boolean);
  return names.length ? names.join(', ') : t('event.unnamedEvent');
}

function pickerCountText(ids, locations) {
  const parts = [
    ids.length === 1
      ? t('event.locationPicker.countOne')
      : t('event.locationPicker.count', { count: ids.length }),
  ];
  let hectares = 0;
  let any = false;
  const missing = [];
  for (const id of ids) {
    const loc = locations.find((l) => l.id === id);
    const ha = loc?.areaHectares ?? loc?.areaHa;
    const n = ha == null || ha === '' ? NaN : Number(ha);
    if (!Number.isFinite(n)) {
      missing.push(loc?.name || id);
      continue;
    }
    hectares += n;
    any = true;
  }
  if (any) parts.push(display(hectares, 'area', getUnitSystem(), 1));
  if (missing.length === 1) parts.push(t('event.locationPicker.noArea', { name: missing[0] }));
  else if (missing.length > 1) parts.push(t('event.locationPicker.noAreaMany', { names: missing.join(', ') }));
  return parts.join(' · ');
}

function finishLocationPick(container, locations, selection, opts, loc) {
  if (typeof opts.onSelect === 'function') opts.onSelect(loc);
  if (container.isConnected) renderLocationPicker(container, locations, selection, opts);
}

export function renderLocationPicker(container, locations, selection, opts = {}) {
  clear(container);
  // Feed storage is not a paddock or a confinement pen. Animal-move and
  // confinement pickers use this function and must not list storage.
  locations = locations.filter(loc => loc.type !== 'storage');
  const multi = !!opts.multi;
  if (multi && !Array.isArray(selection.locationIds)) {
    selection.locationIds = selection.locationId ? [selection.locationId] : [];
  }

  // OI-0105: persist the search query across re-renders (re-render fires on
  // selection click). Query is stored on the container's dataset so it survives
  // the clear() above without leaking across separate picker invocations.
  const query = container.dataset.locationSearchQuery || '';
  const queryLc = query.toLowerCase();

  const allPaddockWindows = getAll('eventPaddockWindows');
  const inUseLocationIds = new Set();
  for (const w of allPaddockWindows) {
    if (!w.dateClosed) inUseLocationIds.add(w.locationId);
  }
  // OI-0286: a paddock open only on the event the Move wizard is closing is
  // selectable (the wizard computes eligibility and passes the ids). Every
  // other in-use paddock stays greyed. Only ids that really are in use count.
  const selfOwnedIds = new Set((opts.selfOwnedIds || []).filter((id) => inUseLocationIds.has(id)));
  const blockedLocationIds = new Set([...inUseLocationIds].filter((id) => !selfOwnedIds.has(id)));

  // Sticky search input at the top of the picker.
  const searchInput = el('input', {
    type: 'text',
    className: 'auth-input',
    placeholder: t('event.locationPicker.search'),
    value: query,
    'data-testid': 'location-picker-search',
    style: { boxSizing: 'border-box' },
  });
  const clearBtn = el('button', {
    type: 'button',
    'data-testid': 'location-picker-search-clear',
    style: {
      position: 'absolute', right: '6px', top: '50%', transform: 'translateY(-50%)',
      border: 'none', background: 'transparent', color: 'var(--text2)',
      cursor: query ? 'pointer' : 'default', fontSize: '16px',
      visibility: query ? 'visible' : 'hidden', padding: '4px',
    },
    onClick: () => {
      container.dataset.locationSearchQuery = '';
      renderLocationPicker(container, locations, selection, opts);
    },
  }, ['\u00D7']);
  const searchWrap = el('div', {
    style: {
      position: 'sticky', top: '0', zIndex: '1', background: 'var(--bg)',
      padding: 'var(--space-2)', borderBottom: '1px solid var(--border)',
      marginBottom: 'var(--space-2)',
    },
  }, [
    el('div', { style: { position: 'relative' } }, [searchInput, clearBtn]),
  ]);
  if (multi) {
    searchWrap.appendChild(el('div', {
      'data-testid': 'location-picker-count',
      style: { fontSize: '12px', color: 'var(--text2)', marginTop: 'var(--space-2)' },
    }, [pickerCountText(selection.locationIds, locations)]));
  }
  searchInput.addEventListener('input', () => {
    container.dataset.locationSearchQuery = searchInput.value;
    renderLocationPicker(container, locations, selection, opts);
    // Preserve focus + caret after re-render.
    const next = container.querySelector('[data-testid="location-picker-search"]');
    if (next) {
      next.focus();
      const v = next.value;
      try { next.setSelectionRange(v.length, v.length); } catch { /* date inputs etc. don't support */ }
    }
  });
  container.appendChild(searchWrap);
  container.appendChild(el('button', {
    type: 'button',
    className: 'btn btn-outline btn-sm',
    'data-testid': 'location-picker-map',
    style: { margin: '0 0 var(--space-2) var(--space-2)' },
    onClick: () => {
      if (multi) {
        const landIds = selection.locationIds.filter((id) => locations.find((l) => l.id === id)?.type !== 'confinement');
        const blockedReasons = {};
        for (const id of blockedLocationIds) {
          blockedReasons[id] = t('event.locationPicker.openOn', { event: openEventLabel(id) });
        }
        openLocationMapPicker({
          mode: 'multi',
          selectedIds: landIds,
          blockedIds: [...blockedLocationIds],
          blockedReasons,
          title: t('event.locationPicker.pickOnMap'),
          onSelect: (ids) => {
            selection.locationIds = ids.slice();
            selection.locationId = ids[0] || null;
            finishLocationPick(container, locations, selection, opts, null);
          },
        });
        return;
      }
      openLocationMapPicker({
        selectedId: selection.locationId,
        title: 'Pick a paddock',
        onSelect: (id) => {
          const loc = locations.find((l) => l.id === id);
          if (!loc) return;
          selection.locationId = id;
          if (Array.isArray(selection.locationIds)) selection.locationIds = [id];
          finishLocationPick(container, locations, selection, opts, loc);
        },
      });
    },
  }, [t('event.locationPicker.pickOnMap')]));

  const matches = locations.filter(loc =>
    !queryLc || (loc.name || '').toLowerCase().includes(queryLc),
  );

  const ready = [];
  const inUse = [];
  const confinement = [];
  const selfOwned = [];

  for (const loc of matches) {
    if (loc.type === 'confinement') {
      confinement.push(loc);
    } else if (selfOwnedIds.has(loc.id)) {
      selfOwned.push(loc);
    } else if (inUseLocationIds.has(loc.id)) {
      inUse.push(loc);
    } else {
      // Without paddock_observations we can't determine recovery status yet.
      // All non-in-use land locations are "Ready" for now.
      ready.push(loc);
    }
  }

  const sections = [
    { key: 'selfOwned', label: t('event.locationPicker.selfOwned'), locs: selfOwned },
    { key: 'ready', label: t('event.locationPicker.ready'), locs: ready },
    { key: 'inUse', label: t('event.locationPicker.inUse'), locs: inUse },
    { key: 'confinement', label: t('event.locationPicker.confinement'), locs: confinement },
  ];

  function applyMultiTap(loc) {
    if (blockedLocationIds.has(loc.id)) return false;
    if (loc.type === 'confinement') {
      selection.locationIds = [loc.id];
      selection.locationId = loc.id;
      return true;
    }
    const next = selection.locationIds.filter((id) => locations.find((l) => l.id === id)?.type !== 'confinement');
    const idx = next.indexOf(loc.id);
    if (idx >= 0) next.splice(idx, 1);
    else next.push(loc.id);
    selection.locationIds = next;
    selection.locationId = next[0] || null;
    return true;
  }

  let anyRendered = false;
  for (const section of sections) {
    if (!section.locs.length) continue;
    anyRendered = true;

    container.appendChild(el('div', { className: 'loc-picker-section' }, [
      el('div', {
        className: 'loc-picker-section-title',
        'data-testid': `location-picker-section-${section.key}`,
      }, [section.label]),
      ...section.locs.map(loc => {
        const blocked = multi && blockedLocationIds.has(loc.id);
        const isSelected = blocked
          ? false
          : (multi ? selection.locationIds.includes(loc.id) : selection.locationId === loc.id);
        const subtitle = blocked
          ? t('event.locationPicker.openOn', { event: openEventLabel(loc.id) })
          : `${paddockFacts(loc).area} · ${paddockFacts(loc).grazed}`;
        const selfOwnedTag = selfOwnedIds.has(loc.id);
        return el('div', {
          className: `loc-picker-item${isSelected ? ' selected' : ''}${blocked ? ' in-use' : ''}`,
          'data-testid': `location-picker-item-${loc.id}`,
          style: blocked ? { cursor: 'default', opacity: '0.7' } : undefined,
          onClick: () => {
            if (multi) {
              if (!applyMultiTap(loc)) return;
              finishLocationPick(container, locations, selection, opts, loc);
              return;
            }
            selection.locationId = loc.id;
            if (Array.isArray(selection.locationIds)) selection.locationIds = [loc.id];
            // OI-0114 NC-1: fire optional onSelect so callers can react to
            // the location choice (e.g. late-bind paddockAcres into a card).
            finishLocationPick(container, locations, selection, opts, loc);
          },
        }, [
          el('span', {}, [loc.name]),
          el('span', { style: { display: 'block', fontSize: '11px', color: 'var(--text2)' } }, [subtitle]),
          ...(selfOwnedTag ? [el('span', {
            'data-testid': `location-picker-self-owned-tag-${loc.id}`,
            style: { display: 'block', fontSize: '11px', color: 'var(--amber-d)' },
          }, [t('event.locationPicker.selfOwnedTag')])] : []),
          getTypeBadgeSmall(loc),
        ]);
      }),
    ]));
  }

  if (!anyRendered && queryLc) {
    container.appendChild(el('div', {
      'data-testid': 'location-picker-empty',
      style: { padding: 'var(--space-3)', fontSize: '13px', color: 'var(--text2)', textAlign: 'center' },
    }, [t('event.locationPicker.noMatches')]));
  }
}

export function getTypeBadgeSmall(loc) {
  if (loc.type === 'confinement') {
    return el('span', { className: 'badge badge-amber' }, [t('location.type.confinement')]);
  }
  const badgeMap = {
    pasture: { cls: 'badge-green', label: t('location.landUse.pasture') },
    mixed_use: { cls: 'badge-teal', label: t('location.landUse.mixedUse') },
    crop: { cls: 'badge-purple', label: t('location.landUse.crop') },
  };
  const b = badgeMap[loc.landUse] || { cls: 'badge-green', label: t('location.type.land') };
  return el('span', { className: `badge ${b.cls}` }, [b.label]);
}

// ---------------------------------------------------------------------------
// Group picker
// ---------------------------------------------------------------------------

function renderGroupPicker(container, groups, selection, unitSys) {
  clear(container);

  // Calculate head count per group from memberships
  const memberships = getAll('animalGroupMemberships');
  const animals = getAll('animals');
  const classes = getAll('animalClasses');
  const classMap = {};
  for (const c of classes) classMap[c.id] = c;

  for (const group of groups) {
    const activeMembers = memberships.filter(m => m.groupId === group.id && !m.dateLeft);
    let headCount = 0;

    // Calculate avg weight from class defaults. A composite uses its head count
    // and the class default per head so the average stays a per-head figure.
    let totalWeight = 0;
    let weightCount = 0;
    for (const m of activeMembers) {
      const animal = animals.find(a => a.id === m.animalId);
      const heads = animal?.isBulk === true ? Math.max(0, Math.floor(Number(animal.bulkHeadCount) || 0)) : 1;
      headCount += heads;
      const perHead = animal?.classId ? classMap[animal.classId]?.defaultWeightKg : null;
      if (perHead) {
        totalWeight += perHead * heads;
        weightCount += heads;
      }
    }
    const avgWeightKg = weightCount > 0 ? totalWeight / weightCount : 0;

    const isSelected = selection.groupId === group.id;
    const detailParts = [`${headCount} head`];
    if (avgWeightKg > 0) {
      detailParts.push(display(avgWeightKg, 'weight', unitSys, 0) + ' avg');
    }

    container.appendChild(el('div', {
      className: `loc-picker-item${isSelected ? ' selected' : ''}`,
      'data-testid': `group-picker-item-${group.id}`,
      onClick: () => {
        selection.groupId = group.id;
        // Auto-fill head count and avg weight
        const hcInput = document.querySelector('[data-testid="create-event-head-count"]');
        const awInput = document.querySelector('[data-testid="create-event-avg-weight"]');
        if (hcInput) hcInput.value = headCount;
        if (awInput) {
          awInput.value = unitSys === 'imperial' && avgWeightKg > 0
            ? Math.round(avgWeightKg * 2.20462)
            : Math.round(avgWeightKg);
        }
        renderGroupPicker(container, groups, selection, unitSys);
      },
    }, [
      el('div', {}, [
        el('span', { style: { fontWeight: '500' } }, [group.name]),
        el('div', { className: 'window-detail' }, [detailParts.join(' · ')]),
      ]),
    ]));
  }
}

// ---------------------------------------------------------------------------
// Save event (creates event + paddock window + group window)
// ---------------------------------------------------------------------------

function saveEvent(selection, inputs, operationId, farmId, unitSys, statusEl) {
  clear(statusEl);
  statusEl.className = 'auth-error';

  const locationIds = (Array.isArray(selection.locationIds) && selection.locationIds.length)
    ? selection.locationIds.slice()
    : (selection.locationId ? [selection.locationId] : []);
  if (!locationIds.length) {
    statusEl.appendChild(el('span', {}, [t('event.selectLocation')]));
    return;
  }
  if (!selection.groupId) {
    statusEl.appendChild(el('span', {}, [t('event.selectGroup')]));
    return;
  }

  const dateIn = inputs.dateIn.value;
  const timeIn = inputs.timeIn.value || null;
  const headCount = parseInt(inputs.headCount.value, 10);
  let avgWeightKg = parseFloat(inputs.avgWeight.value);

  if (!dateIn) {
    statusEl.appendChild(el('span', {}, [t('validation.startDateRequired')]));
    return;
  }
  if (!headCount || headCount < 1) {
    statusEl.appendChild(el('span', {}, [t('validation.headCountMin')]));
    return;
  }
  if (!avgWeightKg || avgWeightKg <= 0) {
    statusEl.appendChild(el('span', {}, [t('validation.avgWeightRequired')]));
    return;
  }

  // Convert weight to metric if imperial
  if (unitSys === 'imperial') {
    avgWeightKg = convert(avgWeightKg, 'weight', 'toMetric');
  }

  try {
    // 1. Create event. OI-0117: date_in/time_in dropped — start is derived
    // from the earliest child window (created below).
    const event = EventEntity.create({
      operationId,
      farmId,
      notes: inputs.notes.value.trim() || null,
    });
    add('events', event, EventEntity.validate, EventEntity.toSupabaseShape, 'events');

    // 2. One window, or N windows sharing one open_cohort_id (OI-0102).
    // This dialog has no forage card; each window still gets an open observation.
    const noPasture = !!(inputs.noPasture && inputs.noPasture.isChecked && inputs.noPasture.isChecked());
    const confinement = inputs.confinementFields ? inputs.confinementFields.read() : { confinementReason: null, confinementNote: null };
    const windows = openPaddockWindows({
      operationId,
      eventId: event.id,
      locationIds,
      dateOpened: dateIn,
      timeOpened: timeIn,
      noPasture,
      confinementReason: confinement.confinementReason,
      confinementNote: confinement.confinementNote,
    });
    for (const paddockWindow of windows) {
      if (isNoPasturePw(paddockWindow)) continue; // OI-0256 Sk1
      createObservation(operationId, paddockWindow.locationId, 'open', paddockWindow.id, windowBoundaryIso(paddockWindow, 'open'));
    }

    // 3. Create group window
    const groupWindow = GroupWindowEntity.create({
      operationId,
      eventId: event.id,
      groupId: selection.groupId,
      dateJoined: dateIn,
      timeJoined: timeIn,
      headCount,
      avgWeightKg,
    });
    add('eventGroupWindows', groupWindow, GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');

    createEventSheet.close();
  } catch (err) {
    statusEl.appendChild(el('span', {}, [err.message]));
  }
}
