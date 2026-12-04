-- WRITTEN ONLY / NOT APPLIED. Apply gate: Design PASS, a Tim card and one verified backup
-- (t1928u / t1929u do not cover 062). Never run this from a build session; prod v2 is
-- SELECT-only for GTHO Build. If 061 is present and still unapplied, apply 061 first
-- under its own card and backup, then 062.
-- Held release (050 / 061 pattern): HELD_SCHEMA_VERSIONS includes 62, the compiled
-- ceiling stays 60. Do not amend 060 or 061.
-- Rollback SQL is tests/sql/062-todo-assign-to-all-rollback.sql; it is not a migration file.
-- Migration 062 (#600 / OI-0292 slice 2, Tim t1996s7943): todos.assign_to_all, so a later
-- accepted member sees tasks marked All on their personal filter with no backfill.
--   1. todos.assign_to_all boolean NOT NULL DEFAULT false. No backfill: existing rows
--      stay false (unassigned stays unassigned).
--   2. No RLS change (no new policy, no rewrite of existing todos or todo_assignments
--      policies, no assignee check).
-- Locked scope: session_briefs/TASKS_ALL_AND_MAP_POINT_2026-12-04.md §3.

BEGIN;

ALTER TABLE public.todos
  ADD COLUMN IF NOT EXISTS assign_to_all boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.todos.assign_to_all IS
  '#600 / OI-0292: visible on every accepted member''s personal filter. Default false. No backfill.';

UPDATE public.operations SET schema_version = 62;

COMMIT;
