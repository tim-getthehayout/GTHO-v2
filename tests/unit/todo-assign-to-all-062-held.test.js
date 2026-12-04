/**
 * @file #600 / OI-0292 slice 2 — migration 062 (todos.assign_to_all) is held.
 * Brief session_briefs/TASKS_ALL_AND_MAP_POINT_2026-12-04.md §3 and tests 8–9.
 * RELEASED stays 60, HELD [61, 62], STAGED_COLUMNS[62] names the column,
 * BACKUP_MIGRATIONS[60] is the 061 step; [61] adds assign_to_all as false when absent. 060 is
 * byte-unchanged, 060 and 061 are byte-unchanged.
 * The SQL is covered by tests/sql/run-todo-assign-to-all-062.mjs (PGlite).
 */
import { beforeAll, beforeEach, afterEach, describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, STAGED_TABLES,
  ASSIGN_TO_ALL_SCHEMA_VERSION, isAssignToAllReleased,
} from '../../src/data/schema-release.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { BACKUP_TABLES } from '../../src/data/backup-export.js';
import * as store from '../../src/data/store.js';
import * as Todo from '../../src/entities/todo.js';
import * as OperationMember from '../../src/entities/operation-member.js';
import { renderTodoCard } from '../../src/features/todos/todo-card.js';
import { openTodoSheet } from '../../src/features/todos/todo-sheet.js';
import { renderTodosScreen } from '../../src/features/todos/index.js';
import { todoMatchesUserFilter } from '../../src/features/todos/todo-visibility.js';
import { resetForms, seed, OP } from './manual-entry-helpers.js';
import { t, setLocale } from '../../src/i18n/i18n.js';
import enLocale from '../../src/i18n/locales/en.json';

const repo = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8');
const sha = (rel) => createHash('sha256').update(readFileSync(resolve(process.cwd(), rel))).digest('hex');
const USER_A = '11111111-1111-4111-8111-111111111111';
const q = (root, id) => (root || document).querySelector(`[data-testid="${id}"]`);

beforeAll(() => setLocale('en', enLocale));
beforeEach(() => { resetForms(); });
afterEach(() => { document.body.replaceChildren(); });

describe('062 held markers', () => {
  it('RELEASED stays 60; 62 is held; the staged proof names the one column', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(60);
    expect(HELD_SCHEMA_VERSIONS).toEqual([61, 62]);
    expect(ASSIGN_TO_ALL_SCHEMA_VERSION).toBe(62);
    expect(isAssignToAllReleased()).toBe(false);
    expect(isAssignToAllReleased(62)).toBe(true);
    expect(STAGED_COLUMNS[62]).toEqual({ todos: ['assign_to_all'] });
    expect(STAGED_COLUMNS[60]).toEqual({});
    expect(Object.values(STAGED_TABLES).flat()).not.toContain('todos');
  });

  it('062 is the newest migration file; 060 and 061 are unchanged', () => {
    const files = readdirSync(resolve(process.cwd(), 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    expect(files.at(-1)).toBe('062_todo_assign_to_all.sql');
    expect(files).toContain('061_connector_share_member_names.sql');
    expect(sha('supabase/migrations/061_connector_share_member_names.sql')).toBe(
      'f6e347f014f9f51a0bf17c1b678f19a459d2b3bc6ce2d20ca553622a3953a6a7',
    );
    const sql = repo('supabase/migrations/062_todo_assign_to_all.sql');
    expect(sql).toMatch(/WRITTEN ONLY/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS assign_to_all boolean NOT NULL DEFAULT false/);
    expect(sql).toMatch(/UPDATE public\.operations SET schema_version = 62/);
    expect(sql).not.toMatch(/CREATE POLICY|ALTER POLICY|DROP POLICY/i);
    expect(sql).not.toMatch(/ON public\.todo_assignments/);
    expect(() => repo('tests/sql/062-todo-assign-to-all-rollback.sql')).not.toThrow();
    // The applied 060 (schema-60 release): never amended.
    expect(sha('supabase/migrations/060_bot_connector.sql')).toBe(
      'a0208bcd2b92e33cabfdadddc829f14fbe9d1a125b32f613148e374754d5e448',
    );
  });

  it('BACKUP_MIGRATIONS[60] is the 061 step; [61] adds assign_to_all as false only when absent, and stamps 62', () => {
    expect(BACKUP_TABLES).toHaveProperty('todos');
    const b60 = {
      schema_version: 60,
      tables: {
        operations: [{ id: OP, schema_version: 60 }],
        farm_settings: [{ id: 'fs1' }, { id: 'fs2', connector_share_member_names: true }],
        todos: [{ id: 't1', operation_id: OP, title: 'Unassigned' }],
      },
    };
    const from60 = BACKUP_MIGRATIONS[60](structuredClone(b60));
    expect(from60.schema_version).toBe(61);
    expect(from60.tables.operations[0].schema_version).toBe(61);
    expect(from60.tables.farm_settings.map((r) => r.connector_share_member_names)).toEqual([false, true]);
    expect(from60.tables.todos[0]).not.toHaveProperty('assign_to_all');

    const b61 = {
      schema_version: 61,
      tables: {
        operations: [{ id: OP, schema_version: 61 }],
        todos: [
          { id: 't1', operation_id: OP, title: 'Unassigned' },
          { id: 't2', operation_id: OP, title: 'Already All', assign_to_all: true },
        ],
      },
    };
    const from61 = BACKUP_MIGRATIONS[61](structuredClone(b61));
    expect(from61.schema_version).toBe(62);
    expect(from61.tables.operations[0].schema_version).toBe(62);
    expect(from61.tables.todos.map((r) => r.assign_to_all)).toEqual([false, true]);
  });

  it('the entity has the field but neither sends nor reads it below 62', () => {
    expect(Todo.FIELDS.assignToAll).toMatchObject({ type: 'boolean', sbColumn: 'assign_to_all' });
    const record = Todo.create({ operationId: OP, title: 'Unassigned fixture' });
    expect(record.assignToAll).toBeNull();
    expect(Todo.toSupabaseShape(record)).not.toHaveProperty('assign_to_all');
    expect(() => Todo.toSupabaseShape({ ...record, assignToAll: true })).toThrow(/62/);
    expect(Todo.fromSupabaseShape({
      id: record.id, operation_id: OP, title: 'Unassigned fixture', assign_to_all: true,
    }).assignToAll).toBeNull();
  });
});

describe('062 held UI and filters (test 8)', () => {
  it('hides the All chip, All card mark, and personal-filter All path while 62 is unreleased', () => {
    seed('operationMembers', OperationMember, {
      id: 'member-alex', userId: USER_A, displayName: 'Alex', email: 'alex@example.test', role: 'team_member',
    });
    seed('todos', Todo, { id: 'todo-all', title: 'Check every trough' });
    seed('todos', Todo, { id: 'todo-unassigned', title: 'Unassigned fixture' });
    // The column is held, so toSupabaseShape refuses assignToAll. Stamp the
    // in-memory record only, to prove the UI and filter ignore the flag.
    const allTodo = store.getById('todos', 'todo-all');
    allTodo.assignToAll = true;

    openTodoSheet();
    const sheet = q(document, 'todo-sheet');
    expect(q(sheet, 'todo-assignee-all')).toBeNull();
    expect(q(sheet, `todo-assignee-${USER_A}`)).toBeTruthy();

    const card = renderTodoCard(allTodo, false);
    expect(q(card, 'todo-card-assignee-all')).toBeNull();
    expect(card.textContent).not.toContain(t('todos.assigneeAll'));

    const assignments = store.getAll('todoAssignments');
    expect(todoMatchesUserFilter(allTodo, USER_A, assignments)).toBe(false);
    expect(todoMatchesUserFilter(store.getById('todos', 'todo-unassigned'), USER_A, assignments)).toBe(false);
    expect(todoMatchesUserFilter(allTodo, null, assignments)).toBe(true);

    const root = document.createElement('div');
    document.body.appendChild(root);
    renderTodosScreen(root);
    q(root, `todos-filter-user-${USER_A}`).click();
    expect(q(root, 'todo-card-todo-all')).toBeNull();
    expect(q(root, 'todo-card-todo-unassigned')).toBeNull();
    q(root, 'todos-filter-user-all').click();
    expect(q(root, 'todo-card-todo-all')).toBeTruthy();
    expect(q(root, 'todo-card-todo-unassigned')).toBeTruthy();
  });
});
