-- Migration 075: optional supplier name on stored-feed batches (batches.supplier).
-- Brief: Design brief MIGRATION_075_SUPPLIER_NAMES_LOCKED_2026-12-23.md (Tim card t2643s10422, Dec 23 2026, Source B).
-- FILE ONLY until Tim's apply card with a verified backup.
-- One nullable text column. No backfill. No policy, grant, index, function, or trigger change:
-- RLS on batches is row-level, so the new column inherits the existing batches policies.
-- Held: HELD_SCHEMA_VERSIONS = [75] until the release PR after the verified apply.
BEGIN;
ALTER TABLE public.batches
  ADD COLUMN IF NOT EXISTS supplier text NULL;
ALTER TABLE public.batches
  DROP CONSTRAINT IF EXISTS batches_supplier_check;
ALTER TABLE public.batches
  ADD CONSTRAINT batches_supplier_check
  CHECK (supplier IS NULL OR (length(btrim(supplier)) > 0 AND char_length(supplier) <= 120));
COMMENT ON COLUMN public.batches.supplier IS
  'Reports Source B (Tim card t2643s10422, Dec 23 2026): optional supplier name for a stored-feed batch. NULL = not recorded.';
UPDATE public.operations SET schema_version = 75 WHERE schema_version < 75;
COMMIT;
