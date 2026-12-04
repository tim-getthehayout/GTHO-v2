-- Rollback for supabase/migrations/062_todo_assign_to_all.sql.
-- Not a migration file. PGlite / local only; never run against prod.
-- This branch has no 061, so the stamp returns to 60. If 061 has already been
-- applied, stamp 61 instead of 60.

ALTER TABLE public.todos DROP COLUMN IF EXISTS assign_to_all;

UPDATE public.operations SET schema_version = 60 WHERE schema_version = 62;
