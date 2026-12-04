/** @file Todo create/edit sheet — §17.10. Standard sheet for creating or editing a todo. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet, ensureSheetDOM } from '../../ui/sheet.js';
import { openLocationMapPicker, pinHasCoords } from '../map/picker.js';
import * as store from '../../data/store.js';
import * as todoEntity from '../../entities/todo.js';
import * as todoAssignmentEntity from '../../entities/todo-assignment.js';
import { isAssignToAllReleased } from '../../data/schema-release.js';

const sheet = new Sheet('todo-sheet-wrap');

/** Currently editing todo (null = create mode) */
let editingTodo = null;

/** Execution key for one Save (one per sheet open, so a repeat tap replays). */
export const todoSaveExecutionKey = (operationId) =>
  JSON.stringify([operationId, 'todo-save', crypto.randomUUID(), 1]);

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Open the todo sheet.
 * @param {object} [todo] - Existing todo for edit mode. Omit for create.
 * @param {object} [prefill] - Pre-population context { locationId, animalId }
 */
export function openTodoSheet(todo, prefill) {
  editingTodo = todo || null;
  ensureSheetDOM(SHEET_SHELL);
  renderSheetContent(prefill);
  sheet.open();
}

// ---------------------------------------------------------------------------
// DOM scaffold (created once)
// ---------------------------------------------------------------------------

const SHEET_SHELL = {
  wrapId: 'todo-sheet-wrap',
  wrapTestId: 'todo-sheet',
  onBackdropClick: () => sheet.close(),
  panelChildren: () => [el('div', { id: 'todo-sheet-content' })],
};

// ---------------------------------------------------------------------------
// Sheet content
// ---------------------------------------------------------------------------

function renderSheetContent(prefill) {
  const contentEl = document.getElementById('todo-sheet-content');
  if (!contentEl) return;
  clear(contentEl);

  const isEdit = !!editingTodo;
  const todo = editingTodo || {};

  // Pre-fill values
  const titleVal = todo.title || '';
  const statusVal = todo.status || 'open';
  const locationVal = todo.locationId || prefill?.locationId || null;
  const animalVal = todo.animalId || prefill?.animalId || null;
  const dueDateVal = todo.dueDate || '';
  const noteVal = todo.note || '';
  let draftPin = pinHasCoords({ lat: todo.pointLat, lng: todo.pointLng })
    ? { lat: Number(todo.pointLat), lng: Number(todo.pointLng) }
    : null;

  // One todo id and one durable key for this sheet open: a double-tap
  // Save replays the receipt instead of creating a second row, and a
  // later edit (a new sheet open) gets a new key so it actually writes.
  const operationId = store.getAll('operations')[0]?.id || null;
  const recordId = isEdit ? editingTodo.id : crypto.randomUUID();
  const executionKey = operationId ? todoSaveExecutionKey(operationId) : null;

  // Get existing assignments for edit mode
  const existingAssignments = isEdit
    ? store.getAll('todoAssignments').filter(a => a.todoId === todo.id).map(a => a.userId)
    : [];

  // Track selected assignees
  const selectedAssignees = new Set(existingAssignments);
  const assignToAllReleased = isAssignToAllReleased();
  let assignToAll = assignToAllReleased && todo.assignToAll === true;

  // Title
  contentEl.appendChild(el('h2', { style: { fontSize: '18px', fontWeight: '600', marginBottom: 'var(--space-5)' } }, [
    isEdit ? t('todos.editTask') : t('todos.newTask'),
  ]));

  // Title input
  contentEl.appendChild(el('label', { className: 'form-label' }, [t('todos.fieldTitle')]));
  const titleInput = el('input', {
    className: 'auth-input',
    type: 'text',
    value: titleVal,
    placeholder: t('todos.titlePlaceholder'),
    'data-testid': 'todo-title-input',
  });
  contentEl.appendChild(titleInput);

  // Assignees (multi-select chips). All is exclusive with member chips and
  // is hidden until 062 is released.
  const members = store.getAll('operationMembers');
  if (members.length > 0 || assignToAllReleased) {
    contentEl.appendChild(el('label', { className: 'form-label' }, [t('todos.fieldAssignees')]));
    const chipsContainer = el('div', { className: 'todo-assignee-chips', 'data-testid': 'todo-assignees' });
    const memberChips = new Map();
    let allChip = null;

    function refreshAssigneeChips() {
      if (allChip) allChip.classList.toggle('active', assignToAll);
      for (const [userId, chip] of memberChips) {
        chip.classList.toggle('active', !assignToAll && selectedAssignees.has(userId));
      }
    }

    if (assignToAllReleased) {
      allChip = el('button', {
        type: 'button',
        className: `fp${assignToAll ? ' active' : ''}`,
        'data-testid': 'todo-assignee-all',
        onClick: () => {
          assignToAll = !assignToAll;
          if (assignToAll) selectedAssignees.clear();
          refreshAssigneeChips();
        },
      }, [t('todos.assigneeAll')]);
      chipsContainer.appendChild(allChip);
    }

    for (const member of members) {
      const name = member.displayName || member.email || member.userId;
      const chip = el('button', {
        type: 'button',
        className: `fp${!assignToAll && selectedAssignees.has(member.userId) ? ' active' : ''}`,
        'data-testid': `todo-assignee-${member.userId}`,
        onClick: () => {
          if (assignToAll) {
            assignToAll = false;
            selectedAssignees.clear();
            selectedAssignees.add(member.userId);
          } else if (selectedAssignees.has(member.userId)) {
            selectedAssignees.delete(member.userId);
          } else {
            selectedAssignees.add(member.userId);
          }
          refreshAssigneeChips();
        },
      }, [name]);
      memberChips.set(member.userId, chip);
      chipsContainer.appendChild(chip);
    }
    contentEl.appendChild(chipsContainer);
  }

  // Status select
  contentEl.appendChild(el('label', { className: 'form-label' }, [t('todos.fieldStatus')]));
  const statusSelect = el('select', { className: 'auth-select', 'data-testid': 'todo-status-select' }, [
    el('option', { value: 'open', ...(statusVal === 'open' ? { selected: 'selected' } : {}) }, [t('todos.statusOpen')]),
    el('option', { value: 'in_progress', ...(statusVal === 'in_progress' ? { selected: 'selected' } : {}) }, [t('todos.statusInProgress')]),
    el('option', { value: 'closed', ...(statusVal === 'closed' ? { selected: 'selected' } : {}) }, [t('todos.statusClosed')]),
  ]);
  contentEl.appendChild(statusSelect);

  // Location select
  const locations = store.getAll('locations');
  contentEl.appendChild(el('label', { className: 'form-label' }, [t('todos.fieldLocation')]));
  const locationSelect = el('select', { className: 'auth-select', 'data-testid': 'todo-location-select' }, [
    el('option', { value: '' }, [t('form.noneOption')]),
    ...locations.map(loc =>
      el('option', { value: loc.id, ...(locationVal === loc.id ? { selected: 'selected' } : {}) }, [loc.name])
    ),
  ]);
  const mapBtn = el('button', {
    type: 'button',
    className: 'btn btn-outline btn-sm',
    'data-testid': 'map-pick-button',
    onClick: () => {
      openLocationMapPicker({
        allowModeToggle: true,
        selectedId: locationSelect.value || null,
        pin: draftPin,
        title: t('todos.pickTaskLocation'),
        onConfirm: ({ locationId, pin }) => {
          locationSelect.value = locationId || '';
          draftPin = pinHasCoords(pin) ? { lat: pin.lat, lng: pin.lng } : null;
          renderPinCue();
        },
      });
    },
  }, ['Map']);
  contentEl.appendChild(el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, [locationSelect, mapBtn]));

  const pinCue = el('div', { className: 'todo-pin-cue', 'data-testid': 'todo-pin-cue' });
  function renderPinCue() {
    clear(pinCue);
    if (!pinHasCoords(draftPin)) {
      pinCue.hidden = true;
      return;
    }
    pinCue.hidden = false;
    pinCue.appendChild(el('span', {}, [t('todos.pointOnMap')]));
    pinCue.appendChild(el('button', {
      type: 'button',
      className: 'btn btn-outline btn-sm',
      'data-testid': 'todo-clear-pin',
      onClick: () => {
        draftPin = null;
        renderPinCue();
      },
    }, [t('todos.clearPin')]));
  }
  renderPinCue();
  contentEl.appendChild(pinCue);

  // Animal select
  const animals = store.getAll('animals').filter(a => a.status !== 'culled' && (a.isBulk !== true || a.id === animalVal));
  contentEl.appendChild(el('label', { className: 'form-label' }, [t('todos.fieldAnimal')]));
  const animalSelect = el('select', { className: 'auth-select', 'data-testid': 'todo-animal-select' }, [
    el('option', { value: '' }, [t('form.noneOption')]),
    ...animals.map(a =>
      el('option', { value: a.id, ...(animalVal === a.id ? { selected: 'selected' } : {}) }, [
        `${a.tagNum || ''} ${a.name || ''}`.trim() || a.id,
      ])
    ),
  ]);
  contentEl.appendChild(animalSelect);

  // Due date
  contentEl.appendChild(el('label', { className: 'form-label' }, [t('todos.fieldDueDate')]));
  const dueDateInput = el('input', {
    className: 'auth-input',
    type: 'date',
    value: dueDateVal,
    'data-testid': 'todo-due-date-input',
  });
  contentEl.appendChild(dueDateInput);

  // Note
  contentEl.appendChild(el('label', { className: 'form-label' }, [t('todos.fieldNote')]));
  const noteInput = el('textarea', {
    className: 'auth-input',
    rows: '3',
    placeholder: t('todos.notePlaceholder'),
    'data-testid': 'todo-note-input',
  });
  noteInput.value = noteVal;
  contentEl.appendChild(noteInput);

  // Error display
  const errorEl = el('div', { className: 'auth-error', 'data-testid': 'todo-error', style: { marginTop: 'var(--space-3)' } });
  contentEl.appendChild(errorEl);

  // Action buttons
  const actions = el('div', { className: 'btn-row', style: { marginTop: 'var(--space-5)' } }, [
    el('button', { className: 'btn btn-outline', 'data-testid': 'todo-cancel-btn', onClick: () => sheet.close() }, [t('action.cancel')]),
    el('button', {
      className: 'btn btn-green',
      'data-testid': 'todo-save-btn',
      onClick: () => saveTodo(titleInput, statusSelect, locationSelect, animalSelect, dueDateInput, noteInput, errorEl, selectedAssignees, draftPin, { operationId, recordId, executionKey, assignToAllReleased, getAssignToAll: () => assignToAll }),
    }, [t('action.save')]),
  ]);
  contentEl.appendChild(actions);

  // Delete button (edit mode only)
  if (isEdit) {
    contentEl.appendChild(el('button', {
      className: 'btn btn-red btn-sm',
      style: { marginTop: 'var(--space-4)' },
      'data-testid': 'todo-delete-btn',
      onClick: () => deleteTodo(),
    }, [t('action.delete')]));
  }
}

// ---------------------------------------------------------------------------
// Save / Delete
// ---------------------------------------------------------------------------

function clearAssignments(todoId) {
  const oldAssignments = store.getAll('todoAssignments').filter(a => a.todoId === todoId);
  for (const old of oldAssignments) {
    store.remove('todoAssignments', old.id, 'todo_assignments');
  }
}

function syncAssignments(operationId, todoId, selectedAssignees) {
  const oldAssignments = store.getAll('todoAssignments').filter(a => a.todoId === todoId);
  for (const old of oldAssignments) {
    if (!selectedAssignees.has(old.userId)) {
      store.remove('todoAssignments', old.id, 'todo_assignments');
    }
  }
  const oldUserIds = new Set(oldAssignments.map(a => a.userId));
  for (const userId of selectedAssignees) {
    if (!oldUserIds.has(userId)) {
      const assignment = todoAssignmentEntity.create({ operationId, todoId, userId });
      store.add('todoAssignments', assignment, todoAssignmentEntity.validate, todoAssignmentEntity.toSupabaseShape, 'todo_assignments');
    }
  }
}

function saveTodo(titleInput, statusSelect, locationSelect, animalSelect, dueDateInput, noteInput, errorEl, selectedAssignees, draftPin, { operationId, recordId, executionKey, assignToAllReleased = false, getAssignToAll } = {}) {
  const title = titleInput.value.trim();
  if (!title) {
    clear(errorEl);
    errorEl.appendChild(el('span', {}, [t('todos.titleRequired')]));
    return;
  }

  if (!operationId || !executionKey || !recordId) {
    clear(errorEl);
    errorEl.appendChild(el('span', {}, [t('todos.operationRequired')]));
    return;
  }

  const pointLat = pinHasCoords(draftPin) ? draftPin.lat : null;
  const pointLng = pinHasCoords(draftPin) ? draftPin.lng : null;
  const assignToAll = assignToAllReleased && getAssignToAll?.() === true;
  const fields = {
    title,
    status: statusSelect.value,
    locationId: locationSelect.value || null,
    pointLat,
    pointLng,
    animalId: animalSelect.value || null,
    dueDate: dueDateInput.value || null,
    note: noteInput.value || null,
    ...(assignToAllReleased ? { assignToAll } : {}),
  };

  try {
    store.runDurableWrite(executionKey, () => {
      if (editingTodo) {
        store.update('todos', editingTodo.id, fields, todoEntity.validate, todoEntity.toSupabaseShape, 'todos');
        if (assignToAll) clearAssignments(editingTodo.id);
        else syncAssignments(operationId, editingTodo.id, selectedAssignees);
        return editingTodo.id;
      }
      const newTodo = todoEntity.create({ id: recordId, operationId, ...fields });
      store.add('todos', newTodo, todoEntity.validate, todoEntity.toSupabaseShape, 'todos');
      if (assignToAll) clearAssignments(newTodo.id);
      else syncAssignments(operationId, newTodo.id, selectedAssignees);
      return newTodo.id;
    });
  } catch {
    clear(errorEl);
    errorEl.appendChild(el('span', {}, [t('error.generic')]));
    return;
  }

  sheet.close();
}

function deleteTodo() {
  if (!editingTodo) return;

  // Remove assignments first
  const assignments = store.getAll('todoAssignments').filter(a => a.todoId === editingTodo.id);
  for (const a of assignments) {
    store.remove('todoAssignments', a.id, 'todo_assignments');
  }

  // Remove todo
  store.remove('todos', editingTodo.id, 'todos');
  editingTodo = null;
  sheet.close();
}
