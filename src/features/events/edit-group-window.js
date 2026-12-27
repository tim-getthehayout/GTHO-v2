/** @file Group Window Edit Dialog — open windows only. Save writes date joined and time joined. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet, ensureSheetDOM } from '../../ui/sheet.js';
import { getAll, getById, update, remove } from '../../data/store.js';
import { getUnitSystem } from '../../utils/preferences.js';
import { display, unitLabel } from '../../utils/units.js';
import * as GroupWindowEntity from '../../entities/event-group-window.js';
import { getLiveWindowHeadCount, getLiveWindowAvgWeight } from '../../calcs/window-helpers.js';
import { windowOutlivesEvent, windowStartsBeforeEvent } from '../../calcs/window-bounds.js';
import { getEventStartFloorExcluding } from './event-start.js';
import { getLocalTodayStr } from '../../utils/date-utils.js';
import {
  findGroupDayOverlaps,
  overlapWarningText,
  renderOverlapWarning,
} from './window-integrity.js';

let editGwSheet = null;

const SHEET_SHELL = {
  wrapId: 'edit-gw-wrap',
  panelId: 'edit-gw-panel',
  zIndex: '220',
  onBackdropClick: () => editGwSheet?.close(),
};

/**
 * Open the group window edit dialog.
 * @param {object} gw — the event_group_window record
 * @param {object} event — the parent event
 * @param {string} operationId
 */
export function openEditGroupWindowDialog(gw, event, _operationId) {
  if (!gw || gw.dateLeft != null) return;
  ensureSheetDOM(SHEET_SHELL);
  if (!editGwSheet) editGwSheet = new Sheet('edit-gw-wrap');
  const panel = document.getElementById('edit-gw-panel');
  if (!panel) return;
  clear(panel);
  panel.appendChild(el('div', { className: 'sheet-handle' }));

  const unitSys = getUnitSystem();
  const group = getById('groups', gw.groupId);
  const groupName = group?.name || 'Group';
  const wUnit = unitLabel('weight', unitSys);

  panel.appendChild(el('div', { style: { fontSize: '16px', fontWeight: '600', marginBottom: '4px' } }, ['Edit group window']));
  panel.appendChild(el('div', { style: { fontSize: '13px', color: 'var(--text2)', marginBottom: '14px' } }, [groupName]));

  // Date joined + time
  const dateJoinedInput = el('input', { type: 'date', value: gw.dateJoined || '' });
  const timeJoinedInput = el('input', { type: 'time', value: gw.timeJoined || '' });
  panel.appendChild(el('div', { className: 'two' }, [
    el('div', { className: 'field' }, [el('label', {}, ['Date joined']), dateJoinedInput]),
    el('div', { className: 'field' }, [el('label', {}, ['Time joined ', el('span', { style: { fontSize: '10px', color: 'var(--text2)' } }, ['optional'])]), timeJoinedInput]),
  ]));

  // Head count + avg weight are system-generated view-only labels on an open window.
  const memberships = getAll('animalGroupMemberships');
  const animals = getAll('animals');
  const animalClasses = getAll('animalClasses');
  const animalWeightRecords = getAll('animalWeightRecords');
  const nowStr = getLocalTodayStr();
  const headCountDisplay = getLiveWindowHeadCount(gw, { memberships, animals, now: nowStr });
  const avgWeightKgDisplay = getLiveWindowAvgWeight(gw, { memberships, animals, animalClasses, animalWeightRecords, now: nowStr });
  const weightText = avgWeightKgDisplay > 0 ? display(avgWeightKgDisplay, 'weight', unitSys, 0) : '—';
  panel.appendChild(el('div', { className: 'two' }, [
    el('div', { className: 'field' }, [
      el('label', {}, ['Head count']),
      el('div', { className: 'form-static-value', 'data-testid': 'edit-gw-head-count-live' }, [String(headCountDisplay)]),
    ]),
    el('div', { className: 'field' }, [
      el('label', {}, [`Avg weight (${wUnit})`]),
      el('div', { className: 'form-static-value', 'data-testid': 'edit-gw-avg-weight-live' }, [weightText]),
    ]),
  ]));
  panel.appendChild(el('div', { className: 'form-hint', style: { fontSize: '11px', color: 'var(--text2)', marginBottom: 'var(--space-3)' } }, [
    t('event.systemGeneratedCaption'),
  ]));

  const overlapWarningEl = el('div', {
    className: 'form-hint',
    'data-testid': 'edit-gw-overlap-warning',
    hidden: 'true',
    style: { color: 'var(--amber-d)', marginBottom: 'var(--space-2)' },
  });
  const refreshOverlapWarning = () => {
    const overlaps = findGroupDayOverlaps(
      {
        groupId: gw.groupId,
        dateJoined: dateJoinedInput.value,
        dateLeft: gw.dateLeft || null,
      },
      { ignoreWindowIds: [gw.id], todayStr: getLocalTodayStr() },
    );
    const first = overlaps[0];
    renderOverlapWarning(overlapWarningEl, first ? overlapWarningText({
      start: first.start,
      end: first.end,
      eventLabel: first.eventLabel,
    }) : '');
  };
  dateJoinedInput.addEventListener('input', refreshOverlapWarning);

  const statusEl = el('div', { className: 'auth-error' });
  panel.appendChild(overlapWarningEl);
  panel.appendChild(statusEl);
  refreshOverlapWarning();

  // Save function with date validation
  function saveChanges() {
    clear(statusEl);
    const newDateJoined = dateJoinedInput.value;

    // Validation
    if (!newDateJoined) { statusEl.appendChild(el('span', {}, ['Date joined is required'])); return; }
    // OI-0117: floor against siblings — see edit-paddock-window.js for rationale.
    // OI-0187: compare against `floorDate.date`, not the object — see same note.
    const floorDate = getEventStartFloorExcluding(event.id, gw.id, 'group');
    const startBound = windowStartsBeforeEvent(floorDate?.date, { dateJoined: newDateJoined }, { kind: 'group' });
    if (!startBound.ok) { statusEl.appendChild(el('span', {}, [t(startBound.key)])); return; }
    const bound = windowOutlivesEvent(event, { dateJoined: newDateJoined, dateLeft: null }, { kind: 'group' });
    if (!bound.ok && bound.column === 'date_joined') { statusEl.appendChild(el('span', {}, [t(bound.key)])); return; }
    if (!bound.ok) { statusEl.appendChild(el('span', {}, [t(bound.key)])); return; }

    const changes = {
      dateJoined: newDateJoined,
      timeJoined: timeJoinedInput.value || null,
    };

    update('eventGroupWindows', gw.id, changes, GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows');
    editGwSheet.close();
  }

  // Buttons
  panel.appendChild(el('div', { className: 'btn-row', style: { marginTop: '14px' } }, [
    el('button', { className: 'btn btn-green', onClick: saveChanges }, ['Save']),
    el('button', { className: 'btn btn-outline', onClick: () => editGwSheet.close() }, ['Cancel']),
  ]));

  // Delete window — OI-0094 entry #9: confirm dialog warns this is for cleanup of mistakes only.
  panel.appendChild(el('div', { style: { marginTop: '12px', paddingTop: '12px', borderTop: '0.5px solid var(--border)' } }, [
    el('button', { className: 'btn btn-outline btn-sm', style: { color: 'var(--red)', borderColor: 'var(--red)', width: '100%' }, onClick: () => {
      if (!window.confirm(t('event.deleteWindowConfirm'))) return;
      remove('eventGroupWindows', gw.id, 'event_group_windows');
      editGwSheet.close();
    } }, ['Delete window']),
  ]));

  editGwSheet.open();
}
