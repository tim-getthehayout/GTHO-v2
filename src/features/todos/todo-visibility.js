/** @file Todo list visibility helpers — #600 / OI-0292 slice 2. */

import { isAssignToAllReleased } from '../../data/schema-release.js';

/**
 * Default All filter (userId is null) shows every task, including unassigned.
 * A personal filter includes a todo assigned to that member, or (once 062
 * is released) a todo with assignToAll. Unassigned tasks stay hidden on a
 * personal filter. The flag is ignored while 062 is held.
 */
export function todoMatchesUserFilter(todo, userId, assignments, assignToAllReleased = isAssignToAllReleased()) {
  if (!userId) return true;
  if (assignToAllReleased && todo.assignToAll === true) return true;
  return assignments.some((a) => a.todoId === todo.id && a.userId === userId);
}

/** Dashboard open-tasks membership: every non-closed todo. Unchanged by All. */
export function openTodosForDashboard(todos) {
  return todos.filter((td) => td.status !== 'closed');
}
