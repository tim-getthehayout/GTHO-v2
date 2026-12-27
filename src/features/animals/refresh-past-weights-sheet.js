/** @file Animals — Refresh past weights for the filtered group stays.
 * On for an owner or admin once schema 79 is released.
 */
import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet, ensureSheetDOM, resetSheetScrollLock } from '../../ui/sheet.js';
import { getAll, getById, add, update, isCurrentUserOwnerOrAdmin } from '../../data/store.js';
import { getUser } from '../auth/session.js';
import { getCurrentUserRole } from '../settings/member-management.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { formatMeasure } from '../../utils/units.js';
import { formatShortDate } from '../../utils/date-format.js';
import { formatDateTime, getLocalTodayStr } from '../../utils/date-utils.js';
import { farmZone } from '../../calcs/primitives/time.js';
import { animalDisplayName } from './animal-label.js';
import { isAnimalArchived } from '../cert/certification-helpers.js';
import { deriveBullExposureIntervals, pregnancyCheckAnimalIds } from '../../calcs/bull-exposure.js';
import * as GroupWindowEntity from '../../entities/event-group-window.js';
import * as RunEntity from '../../entities/weight-refresh-run.js';
import {
  defaultClosedWindowRange,
  dmiDeltaLabel,
  weightDeltaLabel,
  weightsMatchOnScreen,
} from '../../calcs/past-event-weight-refresh.js';
import { weightDeltaNode, weightRefreshContext } from '../events/adjust-window-weight.js';
import {
  listFilteredClosedWindows,
  memberMatchesCriteria,
  weightChangedSinceRun,
} from '../../calcs/filtered-past-weight-refresh.js';

const WRAP_ID = 'animals-past-refresh-wrap';
const PANEL_ID = 'animals-past-refresh-panel';

let sheet = null;
let view = null;

const SHELL = {
  wrapId: WRAP_ID,
  panelId: PANEL_ID,
  zIndex: '230',
  panelStyle: { width: 'min(96vw, 960px)', maxWidth: '100%', overflowX: 'hidden' },
  onBackdropClick: () => closeSheet(),
};

function closeSheet() {
  if (sheet) sheet.close();
}

function asSet(value) {
  if (value instanceof Set) return new Set(value);
  if (!value) return new Set();
  return new Set(Array.isArray(value) ? value : Object.values(value));
}

function freezeSnapshot(snapshot = {}) {
  return {
    selectedGroupIds: asSet(snapshot.selectedGroupIds),
    cullsSelected: snapshot.cullsSelected === true,
    selectedSpecies: asSet(snapshot.selectedSpecies),
    selectedClassIds: asSet(snapshot.selectedClassIds),
    selectedStatuses: asSet(snapshot.selectedStatuses),
    missingWeightFilter: snapshot.missingWeightFilter === true,
    searchQuery: snapshot.searchQuery || '',
    showArchivedAnimals: snapshot.showArchivedAnimals === true,
  };
}

function sameOperation(operationId) {
  return (row) => !operationId || !row?.operationId || row.operationId === operationId;
}

function criteriaFrom(snapshot) {
  const statuses = snapshot.selectedStatuses;
  let pregnancyCheckIds = null;
  if (statuses.has('pregnancy_check')) {
    const animals = getAll('animals');
    const animalClasses = getAll('animalClasses');
    const intervals = deriveBullExposureIntervals({
      animals,
      animalClasses,
      memberships: getAll('animalGroupMemberships'),
      eventGroupWindows: getAll('eventGroupWindows'),
      cattleOnly: false,
    });
    pregnancyCheckIds = pregnancyCheckAnimalIds({
      animals,
      animalClasses,
      intervals,
      calvingRecords: getAll('animalCalvingRecords'),
      farmSettings: getAll('farmSettings')[0] || null,
    });
  }
  return {
    species: snapshot.selectedSpecies,
    classIds: snapshot.selectedClassIds,
    statuses,
    missingWeight: snapshot.missingWeightFilter,
    search: snapshot.searchQuery,
    today: getLocalTodayStr(),
    pregnancyCheckIds,
  };
}

function buildContext(operationId, snapshot) {
  const operation = getById('operations', operationId);
  const unitSystem = operation?.unitSystem || getUnitSystem();
  const base = weightRefreshContext(unitSystem);
  const keep = sameOperation(operationId);
  base.events = base.events.filter(keep);
  base.groupWindows = base.groupWindows.filter(keep);
  base.memberships = base.memberships.filter(keep);
  base.animals = base.animals.filter(keep);
  base.animalClasses = base.animalClasses.filter(keep);
  base.groups = base.groups.filter(keep);
  base.timezone = farmZone(operation).tz;
  base.criteria = criteriaFrom(snapshot);
  return base;
}

function loadRows() {
  const rangeOk = !!(view.start && view.end && view.start <= view.end);
  view.rangeError = rangeOk ? '' : t('tools.refreshPastWeights.invalidRange');
  view.ctx = buildContext(view.operationId, view.snapshot);
  view.previews = rangeOk
    ? listFilteredClosedWindows({
      start: view.start,
      end: view.end,
      groupIds: view.snapshot.selectedGroupIds,
      ...view.ctx,
    })
    : [];
  view.checks = new Set(view.previews.filter((row) => row.checkedDefault).map((row) => row.windowId));
}

async function allowOwnerAdmin(operationId) {
  const role = await getCurrentUserRole(operationId);
  if (role) return role === 'owner' || role === 'admin';
  return isCurrentUserOwnerOrAdmin(operationId);
}

function namesOf(ids, rows, labelOf) {
  return [...ids].map((id) => labelOf(rows.find((row) => row && row.id === id)) || t('event.unnamedGroup'));
}

function statusLabel(code) {
  if (code === 'open') return t('animal.pastRefresh.statusOpen');
  if (code === 'confirmed_bred') return t('animal.pastRefresh.statusBred');
  if (code === 'pregnancy_check') return t('animal.pastRefresh.statusPreg');
  return code;
}

function filterLines(snapshot) {
  const groups = getAll('groups');
  const classes = getAll('animalClasses');
  const groupNames = namesOf(snapshot.selectedGroupIds, groups, (row) => row?.name).join(', ');
  const species = [...snapshot.selectedSpecies];
  const classNames = namesOf(snapshot.selectedClassIds, classes, (row) => row?.name).filter(Boolean);
  const statuses = ['open', 'confirmed_bred', 'pregnancy_check'].filter((code) => snapshot.selectedStatuses.has(code));
  return [
    t('animal.pastRefresh.frozen'),
    t('animal.pastRefresh.group', { names: groupNames }),
    species.length
      ? t('animal.pastRefresh.speciesSome', { names: species.map((key) => t(`animal.species.${key}`)).join(', ') })
      : t('animal.pastRefresh.speciesAll'),
    classNames.length
      ? t('animal.pastRefresh.classSome', { names: classNames.join(', ') })
      : t('animal.pastRefresh.classAll'),
    statuses.length
      ? t('animal.pastRefresh.statusSome', { names: statuses.map(statusLabel).join(', ') })
      : t('animal.pastRefresh.statusAny'),
    snapshot.missingWeightFilter ? t('animal.pastRefresh.missingOn') : t('animal.pastRefresh.missingOff'),
    snapshot.searchQuery
      ? t('animal.pastRefresh.searchSome', { query: snapshot.searchQuery })
      : t('animal.pastRefresh.searchNone'),
    snapshot.showArchivedAnimals ? t('animal.pastRefresh.archivedOn') : t('animal.pastRefresh.archivedOff'),
    t('animal.pastRefresh.pastMembers'),
    t('animal.pastRefresh.currentClass'),
  ];
}

function matchedAnimals(snapshot, criteria) {
  const classes = new Map(getAll('animalClasses').map((row) => [row.id, row]));
  const records = getAll('animalWeightRecords');
  const live = getAll('animalGroupMemberships').filter((row) => row && !row.dateLeft);
  let animals = getAll('animals').filter((animal) => animal
    && animal.active !== false
    && (snapshot.showArchivedAnimals || !isAnimalArchived(animal)));
  if (snapshot.selectedGroupIds.size > 0) {
    const ids = new Set(live.filter((row) => snapshot.selectedGroupIds.has(row.groupId)).map((row) => row.animalId));
    animals = animals.filter((animal) => ids.has(animal.id));
  }
  const lookup = { classes, animalWeightRecords: records };
  return animals
    .filter((animal) => memberMatchesCriteria(animal, criteria, lookup))
    .sort((a, b) => animalDisplayName(a).localeCompare(animalDisplayName(b)));
}

function summaryText() {
  if (view.rangeError) return view.rangeError;
  const rows = view.previews;
  const will = rows.filter((row) => row.status === 'will-update' && view.checks.has(row.windowId)).length;
  const current = rows.filter((row) => row.status === 'up-to-date').length;
  const manual = rows.filter((row) => row.status === 'head-mismatch' || row.status === 'unclear' || row.status === 'no-weight').length;
  const none = rows.filter((row) => row.status === 'no-selected').length;
  return t('animal.pastRefresh.summary', { n: will, m: rows.length, u: current, s: manual, z: none });
}

function paintSummary() {
  const summary = document.querySelector('[data-testid="animals-past-refresh-summary"]');
  if (summary) summary.textContent = summaryText();
  const saveBtn = document.querySelector('[data-testid="animals-past-refresh-save"]');
  if (saveBtn) saveBtn.disabled = !!view.rangeError || !!view.saving;
}

function resultIcon(status) {
  if (status === 'will-update') return '▶';
  if (status === 'up-to-date') return '✓';
  if (status === 'no-selected') return '◯';
  return '⚠';
}

function needsManual(status) {
  return status === 'head-mismatch' || status === 'unclear' || status === 'no-weight';
}

function weightText(kg, unitSystem) {
  if (kg == null || !Number.isFinite(Number(kg))) return t('animal.pastRefresh.dash');
  return formatMeasure(Number(kg), 'weight', { unitSystem });
}

function newestRun(operationId) {
  const runs = getAll('weightRefreshRuns').filter((row) => row && row.operationId === operationId);
  runs.sort((a, b) => {
    const am = Date.parse(a.createdAt || '') || 0;
    const bm = Date.parse(b.createdAt || '') || 0;
    if (bm !== am) return bm - am;
    return String(b.id).localeCompare(String(a.id));
  });
  return runs[0] || null;
}

function undoableRun(operationId) {
  const newest = newestRun(operationId);
  if (!newest || newest.undoneAt) return null;
  return newest;
}

function memberName(userId) {
  if (!userId) return '';
  const member = getAll('operationMembers').find((row) => row && row.userId === userId);
  const name = member?.displayName ? String(member.displayName).trim() : '';
  return name;
}

function whenText(iso, operationId) {
  const operation = getById('operations', operationId);
  return formatDateTime(iso, farmZone(operation).tz);
}

function filterSummaryPayload(snapshot) {
  const groups = getAll('groups');
  const classes = getAll('animalClasses');
  const groupIds = [...snapshot.selectedGroupIds];
  const classIds = [...snapshot.selectedClassIds];
  return {
    groupIds,
    groupNames: groupIds.map((id) => groups.find((row) => row.id === id)?.name || t('event.unnamedGroup')),
    species: [...snapshot.selectedSpecies],
    classIds,
    classNames: classIds.map((id) => classes.find((row) => row.id === id)?.name || ''),
    statuses: [...snapshot.selectedStatuses],
    missingWeight: snapshot.missingWeightFilter === true,
    search: snapshot.searchQuery || '',
    showArchived: snapshot.showArchivedAnimals === true,
  };
}

function writeAvg(id, kg) {
  update(
    'eventGroupWindows',
    id,
    { avgWeightKg: kg },
    GroupWindowEntity.validate,
    GroupWindowEntity.toSupabaseShape,
    'event_group_windows',
  );
}

function rollbackWindows(items, field) {
  for (const item of items) {
    try {
      writeAvg(item.id, item[field]);
    } catch {
      // The farmer-facing line still says nothing was kept.
    }
  }
}

function cell(label, testid, children) {
  return el('td', { 'data-label': label, 'data-testid': testid }, children);
}

function renderTable() {
  const host = document.getElementById('animals-past-refresh-list');
  if (!host) return;
  clear(host);
  if (view.rangeError) return;
  if (!view.previews.length) {
    host.appendChild(el('div', { 'data-testid': 'animals-past-refresh-empty' }, [
      t('tools.refreshPastWeights.empty'),
    ]));
    return;
  }
  const unitSystem = view.ctx.unitSystem;
  const headers = [
    t('animal.pastRefresh.colSave'),
    t('animal.pastRefresh.colEvent'),
    t('animal.pastRefresh.colGroup'),
    t('animal.pastRefresh.colDates'),
    t('animal.pastRefresh.colSaved'),
    t('animal.pastRefresh.colNew'),
    t('animal.pastRefresh.colChange'),
    t('animal.pastRefresh.colDmi'),
    t('animal.pastRefresh.colHeads'),
    t('animal.pastRefresh.colResult'),
  ];
  const table = el('table', { className: 'refresh-weights-table' }, [
    el('thead', {}, [el('tr', {}, headers.map((label) => el('th', { scope: 'col' }, [label])))]),
  ]);
  const body = el('tbody', {});
  for (const row of view.previews) {
    const box = el('input', {
      type: 'checkbox',
      'data-testid': `animals-past-refresh-check-${row.windowId}`,
      'aria-label': row.reason,
      disabled: row.disabled,
      checked: view.checks.has(row.windowId),
    });
    box.addEventListener('change', () => {
      if (!box.isConnected) return;
      const on = box.checked;
      if (on === view.checks.has(row.windowId)) return;
      if (on) view.checks.add(row.windowId);
      else view.checks.delete(row.windowId);
      paintSummary();
    });
    const delta = el('span', {});
    delta.appendChild(weightDeltaNode(weightDeltaLabel(row.newAvgWeightKg, row.savedAvgWeightKg, unitSystem)));
    const dmi = el('span', { className: 'refresh-weights-dmi-value' });
    if (row.newAvgWeightKg == null) {
      dmi.appendChild(document.createTextNode(t('animal.pastRefresh.dash')));
    } else {
      const savedText = formatMeasure(row.savedDmiKgDay, 'weight', { unitSystem });
      const proposedText = formatMeasure(row.proposedDmiKgDay, 'weight', { unitSystem });
      dmi.appendChild(document.createTextNode(`${savedText} → ${proposedText} `));
      dmi.appendChild(weightDeltaNode(dmiDeltaLabel(row.proposedDmiKgDay, row.savedDmiKgDay, unitSystem)));
    }
    const result = el('div', { 'data-testid': `animals-past-refresh-result-${row.windowId}` }, [
      el('span', { 'aria-hidden': 'true' }, [`${resultIcon(row.status)} `]),
      row.reason,
    ]);
    if (needsManual(row.status)) {
      result.appendChild(el('div', {}, [t('animal.pastRefresh.manualHint')]));
    }
    body.appendChild(el('tr', { 'data-testid': `animals-past-refresh-row-${row.windowId}` }, [
      cell(headers[0], `animals-past-refresh-save-cell-${row.windowId}`, [box]),
      cell(headers[1], `animals-past-refresh-event-${row.windowId}`, [row.eventLabel]),
      cell(headers[2], `animals-past-refresh-group-${row.windowId}`, [row.groupName]),
      cell(headers[3], `animals-past-refresh-dates-${row.windowId}`, [
        `${formatShortDate(row.dateJoined)} → ${formatShortDate(row.dateLeft)}`,
      ]),
      cell(headers[4], `animals-past-refresh-saved-${row.windowId}`, [weightText(row.savedAvgWeightKg, unitSystem)]),
      cell(headers[5], `animals-past-refresh-new-${row.windowId}`, [weightText(row.newAvgWeightKg, unitSystem)]),
      cell(headers[6], `animals-past-refresh-delta-${row.windowId}`, [delta]),
      cell(headers[7], `animals-past-refresh-dmi-${row.windowId}`, [dmi]),
      cell(headers[8], `animals-past-refresh-heads-${row.windowId}`, [
        t('animal.pastRefresh.heads', { selected: row.selectedHeads, notSelected: row.notSelectedHeads }),
      ]),
      cell(headers[9], `animals-past-refresh-result-cell-${row.windowId}`, [result]),
    ]));
  }
  table.appendChild(body);
  host.appendChild(table);
}

function stayUnit(count) {
  return Number(count) === 1 ? t('animal.pastRefresh.stay') : t('animal.pastRefresh.stays');
}

function undoResultText(restored, changed, missing) {
  const restoredLine = Number(restored) === 1
    ? t('animal.pastRefresh.undoRestoredOne')
    : t('animal.pastRefresh.undoRestoredMany', { r: restored });
  const changedLine = Number(changed) === 1
    ? t('animal.pastRefresh.undoChangedOne')
    : t('animal.pastRefresh.undoChangedMany', { s: changed });
  const missingLine = Number(missing) === 1
    ? t('animal.pastRefresh.undoMissingOne')
    : t('animal.pastRefresh.undoMissingMany', { m: missing });
  return `${restoredLine} ${changedLine} ${missingLine}`;
}

function renderUndo(run) {
  if (!run) return null;
  const when = whenText(run.createdAt, view.operationId);
  const count = Array.isArray(run.affectedWindows) ? run.affectedWindows.length : 0;
  const name = memberName(run.createdBy);
  const unit = stayUnit(count);
  const banner = name
    ? t('animal.pastRefresh.lastRefreshBy', { when, n: count, unit, name })
    : t('animal.pastRefresh.lastRefresh', { when, n: count, unit });
  const children = [
    el('span', { 'aria-hidden': 'true' }, ['↩ ']),
    banner,
  ];
  if (!view.undoConfirm) {
    children.push(el('button', {
      type: 'button',
      className: 'btn btn-outline',
      'data-testid': 'animals-past-refresh-undo',
      onClick: () => {
        view.undoConfirm = true;
        renderPanel();
      },
    }, [t('animal.pastRefresh.undo')]));
  } else {
    children.push(el('div', { 'data-testid': 'animals-past-refresh-undo-confirm' }, [
      t('animal.pastRefresh.undoConfirm', { when }),
    ]));
    children.push(el('button', {
      type: 'button',
      className: 'btn btn-outline',
      'data-testid': 'animals-past-refresh-undo-do',
      onClick: () => { undoRun(run); },
    }, [t('animal.pastRefresh.undoDo')]));
    children.push(el('button', {
      type: 'button',
      className: 'btn btn-outline',
      'data-testid': 'animals-past-refresh-undo-keep',
      onClick: () => {
        view.undoConfirm = false;
        renderPanel();
      },
    }, [t('animal.pastRefresh.undoKeep')]));
  }
  return el('div', {
    role: 'status',
    'data-testid': 'animals-past-refresh-undo-banner',
  }, children);
}

function renderPanel() {
  const panel = document.getElementById(PANEL_ID);
  if (!panel || !view) return;
  clear(panel);
  const matched = matchedAnimals(view.snapshot, view.ctx.criteria);
  const shown = matched.slice(0, 12);
  const extra = matched.length - shown.length;
  const matchedChildren = [
    t('animal.pastRefresh.matched', { count: matched.length }),
    shown.length ? ` ${shown.map((animal) => animalDisplayName(animal)).join(', ')}` : '',
  ];
  if (extra > 0) matchedChildren.push(` ${t('animal.pastRefresh.matchedMore', { n: extra })}`);
  matchedChildren.push(el('div', {}, [t('animal.pastRefresh.matchedNote')]));

  panel.appendChild(el('div', { className: 'animals-past-refresh-header' }, [
    el('div', { style: { fontSize: '16px', fontWeight: '600' } }, [t('animal.pastRefresh.title')]),
    el('button', {
      type: 'button',
      className: 'btn btn-outline',
      'data-testid': 'animals-past-refresh-cancel-top',
      onClick: () => closeSheet(),
    }, [t('action.cancel')]),
  ]));
  const undo = renderUndo(undoableRun(view.operationId));
  if (undo) panel.appendChild(undo);
  panel.appendChild(el('div', { 'data-testid': 'animals-past-refresh-filters' }, [
    ...filterLines(view.snapshot).map((line) => el('div', {}, [line])),
    el('div', { 'data-testid': 'animals-past-refresh-matched' }, matchedChildren),
  ]));

  const from = el('input', {
    type: 'date',
    'data-testid': 'animals-past-refresh-from',
    value: view.start,
  });
  const to = el('input', {
    type: 'date',
    'data-testid': 'animals-past-refresh-to',
    value: view.end,
  });
  from.addEventListener('change', () => {
    if (!from.isConnected) return;
    const next = from.value;
    if (next === view.start) return;
    view.start = next;
    loadRows();
    renderPanel();
  });
  to.addEventListener('change', () => {
    if (!to.isConnected) return;
    const next = to.value;
    if (next === view.end) return;
    view.end = next;
    loadRows();
    renderPanel();
  });
  panel.appendChild(el('div', { className: 'two' }, [
    el('div', { className: 'field' }, [el('label', {}, [t('animal.pastRefresh.from')]), from]),
    el('div', { className: 'field' }, [el('label', {}, [t('animal.pastRefresh.to')]), to]),
  ]));
  panel.appendChild(el('div', {
    role: 'note',
    className: 'animals-past-refresh-warning',
    'data-testid': 'animals-past-refresh-warning',
  }, [
    el('span', { 'aria-hidden': 'true' }, ['⚠ ']),
    el('strong', {}, [t('animal.pastRefresh.warningLead')]),
    ` ${t('animal.pastRefresh.warning')}`,
  ]));
  panel.appendChild(el('div', {
    role: 'status',
    'aria-live': 'polite',
    'data-testid': 'animals-past-refresh-summary',
  }, [summaryText()]));
  panel.appendChild(el('div', { id: 'animals-past-refresh-list' }));
  panel.appendChild(el('div', {
    role: 'status',
    'aria-live': 'polite',
    'data-testid': 'animals-past-refresh-result',
  }, [view.result || '']));
  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: '12px' } }, [
    el('button', {
      type: 'button',
      className: 'btn btn-green',
      'data-testid': 'animals-past-refresh-save',
      disabled: !!view.rangeError || !!view.saving,
      onClick: () => { saveSelected(); },
    }, [t('animal.pastRefresh.save')]),
    el('button', {
      type: 'button',
      className: 'btn btn-outline',
      'data-testid': 'animals-past-refresh-close',
      onClick: () => closeSheet(),
    }, [t('animal.pastRefresh.close')]),
  ]));
  renderTable();
}

async function saveSelected() {
  if (!view || view.saving || view.rangeError) return;
  const checked = view.previews.filter((row) => view.checks.has(row.windowId));
  if (!checked.length) return;
  view.saving = true;
  paintSummary();
  const allowed = await allowOwnerAdmin(view.operationId);
  if (!view) return;
  if (!allowed) {
    view.saving = false;
    view.result = t('animal.pastRefresh.roleRefusal');
    renderPanel();
    return;
  }
  const ctx = buildContext(view.operationId, view.snapshot);
  view.ctx = ctx;
  const freshRows = listFilteredClosedWindows({
    start: view.start,
    end: view.end,
    groupIds: view.snapshot.selectedGroupIds,
    ...ctx,
  });
  const freshById = new Map(freshRows.map((row) => [row.windowId, row]));
  let skipped = 0;
  let stale = 0;
  const toWrite = [];
  for (const row of checked) {
    const freshGw = getById('eventGroupWindows', row.windowId);
    const fresh = freshById.get(row.windowId);
    if (!freshGw || freshGw.dateLeft == null || !fresh
      || fresh.savedAvgWeightKg !== row.savedAvgWeightKg
      || fresh.newAvgWeightKg !== row.newAvgWeightKg) {
      stale += 1;
      continue;
    }
    if (fresh.status !== 'will-update'
      || weightsMatchOnScreen(fresh.newAvgWeightKg, fresh.savedAvgWeightKg, ctx.unitSystem)) {
      skipped += 1;
      continue;
    }
    toWrite.push({ id: fresh.windowId, kg: fresh.newAvgWeightKg, prev: fresh.savedAvgWeightKg });
  }
  const written = [];
  try {
    for (const item of toWrite) {
      writeAvg(item.id, item.kg);
      written.push(item);
    }
  } catch {
    rollbackWindows(written, 'prev');
    view.saving = false;
    view.result = t('animal.pastRefresh.saveFailed');
    renderPanel();
    return;
  }
  if (written.length) {
    try {
      const run = RunEntity.create({
        operationId: view.operationId,
        createdBy: getUser()?.id || null,
        dateFrom: view.start,
        dateTo: view.end,
        filterSummary: filterSummaryPayload(view.snapshot),
        affectedWindows: written.map((item) => ({
          windowId: item.id,
          prevAvgWeightKg: item.prev,
          writtenAvgWeightKg: item.kg,
        })),
      });
      add('weightRefreshRuns', run, RunEntity.validate, RunEntity.toSupabaseShape, 'weight_refresh_runs');
    } catch {
      rollbackWindows(written, 'prev');
      view.saving = false;
      view.result = t('animal.pastRefresh.saveFailed');
      renderPanel();
      return;
    }
  }
  view.saving = false;
  view.result = t('animal.pastRefresh.result', { n: written.length, s: skipped, t: stale });
  loadRows();
  renderPanel();
}

async function undoRun(run) {
  if (!view || view.saving || !run) return;
  view.saving = true;
  const allowed = await allowOwnerAdmin(view.operationId);
  if (!view) return;
  if (!allowed) {
    view.saving = false;
    view.undoConfirm = false;
    view.result = t('animal.pastRefresh.roleRefusal');
    renderPanel();
    return;
  }
  const restored = [];
  const skippedChanged = [];
  const skippedMissing = [];
  try {
    for (const item of run.affectedWindows || []) {
      const gw = getById('eventGroupWindows', item.windowId);
      if (!gw || gw.dateLeft == null) {
        skippedMissing.push(item.windowId);
        continue;
      }
      if (weightChangedSinceRun(gw.avgWeightKg, item.writtenAvgWeightKg)) {
        skippedChanged.push(item.windowId);
        continue;
      }
      writeAvg(item.windowId, item.prevAvgWeightKg);
      restored.push(item);
    }
    update(
      'weightRefreshRuns',
      run.id,
      {
        undoneAt: new Date().toISOString(),
        undoneBy: getUser()?.id || null,
        undoResult: {
          restored: restored.map((item) => item.windowId),
          skippedChanged,
          skippedMissing,
        },
      },
      RunEntity.validate,
      RunEntity.toSupabaseShape,
      'weight_refresh_runs',
    );
  } catch {
    for (const item of restored) {
      try {
        writeAvg(item.windowId, item.writtenAvgWeightKg);
      } catch {
        // Leave the farmer-facing line as the failure. The run stays open.
      }
    }
    view.saving = false;
    view.undoConfirm = false;
    view.result = t('animal.pastRefresh.undoFailed');
    renderPanel();
    return;
  }
  view.saving = false;
  view.undoConfirm = false;
  view.result = undoResultText(restored.length, skippedChanged.length, skippedMissing.length);
  loadRows();
  renderPanel();
}

/**
 * Open the filtered past-weight dialog. The snapshot is frozen at open.
 * @param {string} operationId
 * @param {object} snapshot
 */
export function openAnimalsPastRefreshSheet(operationId, snapshot) {
  const range = defaultClosedWindowRange();
  view = {
    operationId,
    snapshot: freezeSnapshot(snapshot),
    start: range.start,
    end: range.end,
    ctx: null,
    previews: [],
    checks: new Set(),
    rangeError: '',
    result: '',
    undoConfirm: false,
    saving: false,
  };
  loadRows();
  ensureSheetDOM(SHELL);
  if (!sheet) sheet = new Sheet(WRAP_ID);
  renderPanel();
  sheet.open();
}

/** Test helper: tear the dialog down. */
export function resetAnimalsPastRefreshSheet() {
  closeSheet();
  sheet = null;
  view = null;
  const wrap = document.getElementById(WRAP_ID);
  if (wrap) wrap.remove();
  resetSheetScrollLock();
}
