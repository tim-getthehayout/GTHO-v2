/**
 * @file #600 / OI-0292 slice 2 — migration 062 (todos.assign_to_all) is held.
 * Brief session_briefs/TASKS_ALL_AND_MAP_POINT_2026-12-04.md §3 and tests 8–9.
 * RELEASED stays 60, HELD [62], STAGED_COLUMNS[62] names the column,
 * BACKUP_MIGRATIONS[60] and [61] add it as false when absent, 060 is
 * byte-unchanged, and 061 is not amended (it is not on this branch).
 * The SQL is covered by tests/sql/run-todo-assign-to-all-062.mjs (PGlite).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import {
  RELEASED_SCHEMA_VERSION, HELD_SCHEMA_VERSIONS, STAGED_COLUMNS, STAGED_TABLES,
  ASSIGN_TO_ALL_SCHEMA_VERSION, isAssignToAllReleased,
} from '../../src/data/schema-release.js';
import { BACKUP_MIGRATIONS } from '../../src/data/backup-migrations.js';
import { BACKUP_TABLES } from '../../src/data/backup-export.js';

const repo = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8');
const sha = (rel) => createHash('sha256').update(readFileSync(resolve(process.cwd(), rel))).digest('hex');
const OP = '00000000-0000-4000-8000-000000000062';

describe('062 held markers', () => {
  it('RELEASED stays 60; 62 is held; the staged proof names the one column', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(60);
    expect(HELD_SCHEMA_VERSIONS).toEqual([62]);
    expect(ASSIGN_TO_ALL_SCHEMA_VERSION).toBe(62);
    expect(isAssignToAllReleased()).toBe(false);
    expect(isAssignToAllReleased(62)).toBe(true);
    expect(STAGED_COLUMNS[62]).toEqual({ todos: ['assign_to_all'] });
    expect(STAGED_COLUMNS[60]).toEqual({});
    expect(Object.values(STAGED_TABLES).flat()).not.toContain('todos');
  });

  it('062 is the newest migration file; 060 is unchanged; 061 is not amended', () => {
    const files = readdirSync(resolve(process.cwd(), 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    expect(files.at(-1)).toBe('062_todo_assign_to_all.sql');
    expect(files.filter((f) => f.startsWith('061_'))).toEqual([]);
    const sql = repo('supabase/migrations/062_todo_assign_to_all.sql');
    expect(sql).toMatch(/WRITTEN ONLY/);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS assign_to_all boolean NOT NULL DEFAULT false/);
    expect(sql).toMatch(/UPDATE public\.operations SET schema_version = 62/);
    expect(sql).not.toMatch(/CREATE POLICY|ALTER POLICY|DROP POLICY/i);
    expect(sql).not.toMatch(/todo_assignments/);
    expect(() => repo('tests/sql/062-todo-assign-to-all-rollback.sql')).not.toThrow();
    // The applied 060 (schema-60 release): never amended.
    expect(sha('supabase/migrations/060_bot_connector.sql')).toBe(
      'a0208bcd2b92e33cabfdadddc829f14fbe9d1a125b32f613148e374754d5e448',
    );
  });

  it('BACKUP_MIGRATIONS[60] and [61] add the column as false only when absent, and stamp 62', () => {
    expect(BACKUP_TABLES).toContain('todos');
    const b60 = {
      schema_version: 60,
      tables: {
        operations: [{ id: OP, schema_version: 60 }],
        todos: [
          { id: 't1', operation_id: OP, title: 'Unassigned' },
          { id: 't2', operation_id: OP, title: 'Already All', assign_to_all: true },
        ],
      },
    };
    const from60 = BACKUP_MIGRATIONS[60](structuredClone(b60));
    expect(from60.schema_version).toBe(62);
    expect(from60.tables.operations[0].schema_version).toBe(62);
    expect(from60.tables.todos.map((r) => r.assign_to_all)).toEqual([false, true]);

    const b61 = {
      schema_version: 61,
      tables: {
        operations: [{ id: OP, schema_version: 61 }],
        todos: [{ id: 't1', operation_id: OP, title: 'Unassigned' }],
      },
    };
    const from61 = BACKUP_MIGRATIONS[61](structuredClone(b61));
    expect(from61.schema_version).toBe(62);
    expect(from61.tables.operations[0].schema_version).toBe(62);
    expect(from61.tables.todos[0].assign_to_all).toBe(false);
  });
});
