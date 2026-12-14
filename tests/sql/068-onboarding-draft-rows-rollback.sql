-- #437 PR D Phase 2 D3-M1 — rollback of migration 068 (only with Tim's card).
-- Brief: session_briefs/PR_D_PHASE2_D3M1_DRAFT_TABLE_OI-0313_2026-12-13.md §3 (rollback file).
-- Drops the three draft tables (rows, imports, drafts, in that order) and their guards, drops the
-- PDF shape check and page_count, restores the 067 kind list (refused while any pdf row exists)
-- and stamps back to 67.
BEGIN;
DO $rb$ BEGIN
  IF EXISTS (SELECT 1 FROM public.onboarding_files WHERE kind = 'pdf') THEN
    RAISE EXCEPTION 'rollback-068-refused: onboarding_files has pdf rows; delete them first' USING ERRCODE = 'P0001';
  END IF;
END
$rb$;
DROP TABLE IF EXISTS public.onboarding_draft_rows;
DROP TABLE IF EXISTS public.onboarding_draft_imports;
DROP TABLE IF EXISTS public.onboarding_drafts;
DROP FUNCTION IF EXISTS public.onboarding_draft_rows_guard();
DROP FUNCTION IF EXISTS public.onboarding_draft_imports_guard();
DROP FUNCTION IF EXISTS public.onboarding_drafts_guard();
ALTER TABLE public.onboarding_files DROP CONSTRAINT IF EXISTS onboarding_files_pdf_page_shape;
ALTER TABLE public.onboarding_files DROP COLUMN IF EXISTS page_count;
ALTER TABLE public.onboarding_files DROP CONSTRAINT IF EXISTS onboarding_files_kind_check;
ALTER TABLE public.onboarding_files ADD CONSTRAINT onboarding_files_kind_check
  CHECK (kind IN ('spreadsheet','photo','pdf_page'));
UPDATE public.operations SET schema_version = 67 WHERE schema_version = 68;
COMMIT;
