-- Rollback for supabase/migrations/062_todo_assign_to_all.sql.
-- Not a migration file. PGlite / local only; never run against prod.
-- Stamp back to 61 when 061 is already applied (connector_share_member_names
-- present); otherwise 60 (isolated 062 fixture that does not apply 061).

ALTER TABLE public.todos DROP COLUMN IF EXISTS assign_to_all;

UPDATE public.operations
SET schema_version = CASE
  WHEN EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'farm_settings'
      AND column_name = 'connector_share_member_names'
  ) THEN 61
  ELSE 60
END
WHERE schema_version = 62;
