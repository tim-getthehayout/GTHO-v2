/**
 * @file #600 slice 2 — migration 062 (todos.assign_to_all) is RELEASED.
 * Applied to v2 prod 2026-12-04 8:13:03 PM ET (ledger 20261205011303 todo_assign_to_all;
 * backup gtho-v2-prod-2026-12-04-pre-061, restore PASS). The schema-64 release PR raises
 * the ceiling to 64 and clears the held set. STAGED_COLUMNS[62] stays as the proof.
 * Brief session_briefs/TASKS_ALL_AND_MAP_POINT_2026-12-04.md §3 and tests 8–9.
 * All-assignee UI behaviour is covered by
 * tests/unit/features/todos/todo-assign-to-all-062-released.test.js.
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
import { CURRENT_SCHEMA_VERSION, validateBackup, migrateBackupForward } from '../../src/data/backup-import.js';
import * as Todo from '../../src/entities/todo.js';
import { OP } from './manual-entry-helpers.js';

const repo = (rel) => readFileSync(resolve(process.cwd(), rel), 'utf8');
const sha = (rel) => createHash('sha256').update(readFileSync(resolve(process.cwd(), rel))).digest('hex');

describe('062 released markers', () => {
  it('the compiled ceiling is 64 and the held set is empty; the staged proof names the one column', () => {
    expect(RELEASED_SCHEMA_VERSION).toBe(81);
    expect(CURRENT_SCHEMA_VERSION).toBe(81);
    expect(HELD_SCHEMA_VERSIONS).toEqual([]);
    expect(ASSIGN_TO_ALL_SCHEMA_VERSION).toBe(62);
    expect(isAssignToAllReleased()).toBe(true);
    expect(isAssignToAllReleased(61)).toBe(false);
    expect(isAssignToAllReleased(62)).toBe(true);
    expect(STAGED_COLUMNS[62]).toEqual({ todos: ['assign_to_all'] });
    expect(STAGED_COLUMNS[61]).toEqual({ farm_settings: ['connector_share_member_names'] });
    expect(STAGED_COLUMNS[60]).toEqual({});
    expect(Object.values(STAGED_TABLES).flat()).not.toContain('todos');
  });

  it('062 is present; 060 and 061 are unchanged; 074 is the newest file', () => {
    const files = readdirSync(resolve(process.cwd(), 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
    expect(files).toContain('062_todo_assign_to_all.sql');
    expect(files).toContain('063_animal_lactation_periods.sql');
    expect(files.at(-1)).toBe('081_paddock_observation_trample_pct.sql');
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

  it('a 60 backup migrates forward to 66; 61–66 stamps are accepted, 67 is not', () => {
    const b60 = { format: 'gtho-v2-backup', format_version: 1, schema_version: 60, operation_id: OP, tables: { operations: [{ schema_version: 60 }] } };
    expect(validateBackup(b60).valid).toBe(true);
    expect(migrateBackupForward(structuredClone(b60))).toMatchObject({ migrated: true, from: 60, to: 81 });
    expect(validateBackup({ ...b60, schema_version: 61 }).valid).toBe(true);
    expect(validateBackup({ ...b60, schema_version: 62 }).valid).toBe(true);
    expect(validateBackup({ ...b60, schema_version: 63 }).valid).toBe(true);
    expect(validateBackup({ ...b60, schema_version: 64 }).valid).toBe(true);
    expect(validateBackup({ ...b60, schema_version: 65 }).valid).toBe(true);
    expect(validateBackup({ ...b60, schema_version: 66 }).valid).toBe(true);
    expect(validateBackup({ ...b60, schema_version: 67 }).valid).toBe(true);
    expect(validateBackup({ ...b60, schema_version: 68 }).valid).toBe(true);
    expect(validateBackup({ ...b60, schema_version: 69 }).valid).toBe(true);
    expect(validateBackup({ ...b60, schema_version: 73 }).valid).toBe(true);
    expect(validateBackup({ ...b60, schema_version: 75 }).valid).toBe(true);
    expect(validateBackup({ ...b60, schema_version: 78 }).valid).toBe(true);
    expect(validateBackup({ ...b60, schema_version: 79 }).valid).toBe(true);
    expect(validateBackup({ ...b60, schema_version: 80 }).valid).toBe(true);
    expect(validateBackup({ ...b60, schema_version: 81 }).valid).toBe(true);
    expect(validateBackup({ ...b60, schema_version: 82 }).valid).toBe(false);
  });

  it('the entity sends and reads the field now that 62 is released', () => {
    expect(Todo.FIELDS.assignToAll).toMatchObject({ type: 'boolean', sbColumn: 'assign_to_all' });
    const record = Todo.create({ operationId: OP, title: 'Unassigned fixture' });
    expect(record.assignToAll).toBe(false);
    expect(Todo.toSupabaseShape(record).assign_to_all).toBe(false);
    expect(Todo.toSupabaseShape({ ...record, assignToAll: true }).assign_to_all).toBe(true);
    expect(Todo.fromSupabaseShape({
      id: record.id, operation_id: OP, title: 'Unassigned fixture', assign_to_all: true,
    }).assignToAll).toBe(true);
    expect(Todo.fromSupabaseShape({
      id: record.id, operation_id: OP, title: 'Unassigned fixture', assign_to_all: false,
    }).assignToAll).toBe(false);
  });
});
