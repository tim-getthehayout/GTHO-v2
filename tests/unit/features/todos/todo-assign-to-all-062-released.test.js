/**
 * @file #600 slice 2 — All assignee behaviour once 062 is released.
 * Brief session_briefs/TASKS_ALL_AND_MAP_POINT_2026-12-04.md §3 tests 1–7 and 10.
 * The compiled ceiling is 62; this file still pins it via mock. Schema markers
 * live in tests/unit/todo-assign-to-all-062-released.test.js. Synthetic ids only.
 */
import { beforeAll, beforeEach, afterEach, describe, it, expect, vi } from 'vitest';

vi.mock('../../../../src/data/schema-release.js', async (original) => {
  const actual = await original();
  return {
    ...actual,
    RELEASED_SCHEMA_VERSION: 62,
    HELD_SCHEMA_VERSIONS: [63, 64],
    isAssignToAllReleased: (ceiling = 62) => ceiling >= actual.ASSIGN_TO_ALL_SCHEMA_VERSION,
  };
});

import { resetForms, seed, fill, OP } from '../../manual-entry-helpers.js';
import * as store from '../../../../src/data/store.js';
import * as Todo from '../../../../src/entities/todo.js';
import * as TodoAssignment from '../../../../src/entities/todo-assignment.js';
import * as OperationMember from '../../../../src/entities/operation-member.js';
import { t, setLocale } from '../../../../src/i18n/i18n.js';
import enLocale from '../../../../src/i18n/locales/en.json';
import { renderTodoCard } from '../../../../src/features/todos/todo-card.js';
import { openTodoSheet } from '../../../../src/features/todos/todo-sheet.js';
import { renderTodosScreen } from '../../../../src/features/todos/index.js';
import { todoMatchesUserFilter, openTodosForDashboard } from '../../../../src/features/todos/todo-visibility.js';
import { isAssignToAllReleased } from '../../../../src/data/schema-release.js';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const USER_C = '33333333-3333-4333-8333-333333333333';
const TODO_ALL = 'todo-assign-all';
const TODO_UNASSIGNED = 'todo-unassigned';
const TODO_ALEX = 'todo-alex-only';

const q = (root, id) => (root || document).querySelector(`[data-testid="${id}"]`);
const sheet = () => q(document, 'todo-sheet');

function seedMembers() {
  seed('operationMembers', OperationMember, {
    id: 'member-alex', userId: USER_A, displayName: 'Alex', email: 'alex@example.test',
    role: 'team_member', acceptedAt: '2026-12-01T00:00:00.000Z',
  });
  seed('operationMembers', OperationMember, {
    id: 'member-blair', userId: USER_B, displayName: 'Blair', email: 'blair@example.test',
    role: 'team_member', acceptedAt: '2026-12-01T00:00:00.000Z',
  });
}

beforeAll(() => setLocale('en', enLocale));
beforeEach(() => {
  resetForms();
  seedMembers();
});
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('#600 slice 2 All assignee (released)', () => {
  it('entity field round-trips and is sent once 62 is released', () => {
    expect(isAssignToAllReleased()).toBe(true);
    const record = Todo.create({ operationId: OP, title: 'Unassigned fixture' });
    expect(record.assignToAll).toBe(false);
    expect(Todo.toSupabaseShape(record).assign_to_all).toBe(false);
    const all = Todo.create({ operationId: OP, title: 'All task', assignToAll: true });
    expect(Todo.toSupabaseShape(all).assign_to_all).toBe(true);
    expect(Todo.fromSupabaseShape({
      id: all.id, operation_id: OP, title: 'All task', assign_to_all: true,
    }).assignToAll).toBe(true);
    expect(Todo.fromSupabaseShape({
      id: all.id, operation_id: OP, title: 'All task', assign_to_all: false,
    }).assignToAll).toBe(false);
  });

  it('1. All is exclusive with a member chip (on and off in both directions)', () => {
    openTodoSheet();
    const root = sheet();
    const allChip = q(root, 'todo-assignee-all');
    const alex = q(root, `todo-assignee-${USER_A}`);
    expect(allChip).toBeTruthy();
    expect(allChip.textContent).toBe(t('todos.assigneeAll'));
    expect(allChip.classList.contains('active')).toBe(false);

    allChip.click();
    expect(allChip.classList.contains('active')).toBe(true);
    expect(alex.classList.contains('active')).toBe(false);

    alex.click();
    expect(allChip.classList.contains('active')).toBe(false);
    expect(alex.classList.contains('active')).toBe(true);

    allChip.click();
    expect(allChip.classList.contains('active')).toBe(true);
    expect(alex.classList.contains('active')).toBe(false);

    allChip.click();
    expect(allChip.classList.contains('active')).toBe(false);
    expect(alex.classList.contains('active')).toBe(false);
  });

  it('2. Save of an All task writes assign_to_all true and zero assignment rows, in one runDurableWrite', () => {
    seed('todos', Todo, { id: TODO_ALL, title: 'Old title' });
    seed('todoAssignments', TodoAssignment, { id: 'asg-stale', todoId: TODO_ALL, userId: USER_A });
    seed('todoAssignments', TodoAssignment, { id: 'asg-stale-2', todoId: TODO_ALL, userId: USER_B });

    const durableSpy = vi.spyOn(store, 'runDurableWrite');
    openTodoSheet(store.getById('todos', TODO_ALL));
    const root = sheet();
    fill(root, '[data-testid="todo-title-input"]', 'Check every trough');
    q(root, 'todo-assignee-all').click();
    q(root, 'todo-save-btn').click();

    expect(durableSpy).toHaveBeenCalledTimes(1);
    const saved = store.getById('todos', TODO_ALL);
    expect(saved).toMatchObject({ title: 'Check every trough', assignToAll: true });
    expect(store.getAll('todoAssignments').filter((a) => a.todoId === TODO_ALL)).toEqual([]);
    expect(Todo.toSupabaseShape(saved).assign_to_all).toBe(true);
  });

  it('3. Turning All off and choosing a member writes assign_to_all false and the member row, in one durable write', () => {
    seed('todos', Todo, { id: TODO_ALL, title: 'Check every trough', assignToAll: true });
    const durableSpy = vi.spyOn(store, 'runDurableWrite');
    openTodoSheet(store.getById('todos', TODO_ALL));
    const root = sheet();
    expect(q(root, 'todo-assignee-all').classList.contains('active')).toBe(true);
    q(root, `todo-assignee-${USER_A}`).click();
    q(root, 'todo-save-btn').click();

    expect(durableSpy).toHaveBeenCalledTimes(1);
    const saved = store.getById('todos', TODO_ALL);
    expect(saved.assignToAll).toBe(false);
    const rows = store.getAll('todoAssignments').filter((a) => a.todoId === TODO_ALL);
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe(USER_A);
  });

  it('4. The personal filter includes All tasks and excludes unassigned tasks', () => {
    seed('todos', Todo, { id: TODO_ALL, title: 'All task', assignToAll: true });
    seed('todos', Todo, { id: TODO_UNASSIGNED, title: 'Unassigned fixture' });
    seed('todos', Todo, { id: TODO_ALEX, title: 'Alex only' });
    seed('todoAssignments', TodoAssignment, { id: 'asg-alex', todoId: TODO_ALEX, userId: USER_A });

    const assignments = store.getAll('todoAssignments');
    expect(todoMatchesUserFilter(store.getById('todos', TODO_ALL), USER_A, assignments)).toBe(true);
    expect(todoMatchesUserFilter(store.getById('todos', TODO_UNASSIGNED), USER_A, assignments)).toBe(false);
    expect(todoMatchesUserFilter(store.getById('todos', TODO_ALEX), USER_A, assignments)).toBe(true);
    expect(todoMatchesUserFilter(store.getById('todos', TODO_ALEX), USER_B, assignments)).toBe(false);
    expect(todoMatchesUserFilter(store.getById('todos', TODO_ALL), USER_B, assignments)).toBe(true);

    const root = document.createElement('div');
    document.body.appendChild(root);
    renderTodosScreen(root);
    q(root, `todos-filter-user-${USER_A}`).click();
    expect(q(root, `todo-card-${TODO_ALL}`)).toBeTruthy();
    expect(q(root, `todo-card-${TODO_ALEX}`)).toBeTruthy();
    expect(q(root, `todo-card-${TODO_UNASSIGNED}`)).toBeNull();
  });

  it('5. The default All filter still lists unassigned tasks. The dashboard open-tasks list is unchanged', () => {
    seed('todos', Todo, { id: TODO_ALL, title: 'All task', assignToAll: true, status: 'open' });
    seed('todos', Todo, { id: TODO_UNASSIGNED, title: 'Unassigned fixture', status: 'open' });
    seed('todos', Todo, { id: 'todo-closed', title: 'Closed', status: 'closed' });

    const root = document.createElement('div');
    document.body.appendChild(root);
    renderTodosScreen(root);
    expect(q(root, 'todos-filter-user-all').classList.contains('active')).toBe(true);
    expect(q(root, `todo-card-${TODO_ALL}`)).toBeTruthy();
    expect(q(root, `todo-card-${TODO_UNASSIGNED}`)).toBeTruthy();
    expect(q(root, 'todo-card-todo-closed')).toBeNull();

    const open = openTodosForDashboard(store.getAll('todos'));
    expect(open.map((td) => td.id).sort()).toEqual([TODO_ALL, TODO_UNASSIGNED].sort());
    expect(open.some((td) => td.status === 'closed')).toBe(false);
  });

  it('6. After a new accepted member is added, their personal filter includes an existing All task with no extra assignment row and no edit of the todo', () => {
    seed('todos', Todo, { id: TODO_ALL, title: 'Check every trough', assignToAll: true });
    const before = structuredClone(store.getById('todos', TODO_ALL));
    const assignmentCount = store.getAll('todoAssignments').length;

    seed('operationMembers', OperationMember, {
      id: 'member-casey', userId: USER_C, displayName: 'Casey', email: 'casey@example.test',
      role: 'team_member', acceptedAt: '2026-12-04T17:00:00.000Z',
    });

    const assignments = store.getAll('todoAssignments');
    expect(assignments).toHaveLength(assignmentCount);
    expect(todoMatchesUserFilter(store.getById('todos', TODO_ALL), USER_C, assignments)).toBe(true);
    expect(store.getById('todos', TODO_ALL)).toEqual(before);

    const root = document.createElement('div');
    document.body.appendChild(root);
    renderTodosScreen(root);
    q(root, `todos-filter-user-${USER_C}`).click();
    expect(q(root, `todo-card-${TODO_ALL}`)).toBeTruthy();
  });

  it('7. Existing unassigned fixtures do not flip to All (default false)', () => {
    const created = Todo.create({ operationId: OP, title: 'Unassigned fixture' });
    expect(created.assignToAll).toBe(false);
    seed('todos', Todo, { id: TODO_UNASSIGNED, title: 'Unassigned fixture' });
    expect(store.getById('todos', TODO_UNASSIGNED).assignToAll).toBe(false);
    expect(Todo.toSupabaseShape(store.getById('todos', TODO_UNASSIGNED)).assign_to_all).toBe(false);
  });

  it('10. Card detail of an All task shows the All mark, not one avatar per member', () => {
    seed('todos', Todo, { id: TODO_ALL, title: 'Check every trough', assignToAll: true });
    seed('todoAssignments', TodoAssignment, { id: 'asg-stale', todoId: TODO_ALL, userId: USER_A });
    const card = renderTodoCard(store.getById('todos', TODO_ALL), false);
    expect(q(card, 'todo-card-assignee-all')).toBeTruthy();
    expect(q(card, 'todo-card-assignee-all').textContent).toBe(t('todos.assigneeAll'));
    expect(card.querySelectorAll('.todo-avatar').length).toBe(1);
    expect(card.textContent).not.toContain('AL');
    expect(card.textContent).not.toContain('Alex');
  });
});
