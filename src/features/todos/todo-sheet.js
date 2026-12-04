/** @file Todo create/edit sheet — §17.10. Standard sheet for creating or editing a todo. */

import { el, clear } from '../../ui/dom.js';
import { t } from '../../i18n/i18n.js';
import { Sheet, ensureSheetDOM } from '../../ui/sheet.js';
import { openLocationMapPicker, pinHasCoords } from '../map/picker.js';
import * as store from '../../data/store.js';
import * as todoEntity from '../../entities/todo.js';
import * as todoAssignmentEntity from '../../entities/todo-assignment.js';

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

  // Assignees (multi-select chips)
  const members = store.getAll('operationMembers');
  if (members.length > 0) {
    contentEl.appendChild(el('label', { className: 'form-label' }, [t('todos.fieldAssignees')]));
    const chipsContainer = el('div', { className: 'todo-assignee-chips', 'data-testid': 'todo-assignees' });

    for (const member of members) {
      const name = member.displayName || member.email || member.userId;
      const isSelected = selectedAssignees.has(member.userId);
      const chip = el('button', {
        className: `fp${isSelected ? ' active' : ''}`,
        'data-testid': `todo-assignee-${member.userId}`,
        onClick: () => {
          if (selectedAssignees.has(member.userId)) {
            selectedAssignees.delete(member.userId);
            chip.classList.remove('active');
          } else {
            selectedAssignees.add(member.userId);
            chip.classList.add('active');
          }
        },
      }, [name]);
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
      onClick: () => saveTodo(titleInput, statusSelect, locationSelect, animalSelect, dueDateInput, noteInput, errorEl, selectedAssignees, draftPin, { operationId, recordId, executionKey }),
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

function saveTodo(titleInput, statusSelect, locationSelect, animalSelect, dueDateInput, noteInput, errorEl, selectedAssignees, draftPin, { operationId, recordId, executionKey } = {}) {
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
  const fields = {
    title,
    status: statusSelect.value,
    locationId: locationSelect.value || null,
    pointLat,
    pointLng,
    animalId: animalSelect.value || null,
    dueDate: dueDateInput.value || null,
    note: noteInput.value || null,
  };

  try {
    store.runDurableWrite(executionKey, () => {
      if (editingTodo) {
        store.update('todos', editingTodo.id, fields, todoEntity.validate, todoEntity.toSupabaseShape, 'todos');
        syncAssignments(operationId, editingTodo.id, selectedAssignees);
        return editingTodo.id;
      }
      const newTodo = todoEntity.create({ id: recordId, operationId, ...fields });
      store.add('todos', newTodo, todoEntity.validate, todoEntity.toSupabaseShape, 'todos');
      syncAssignments(operationId, newTodo.id, selectedAssignees);
      return newTodo.id;
    });
  } catch (err) {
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
