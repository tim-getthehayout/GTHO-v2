-- #437 PR D Phase 2 D3-M1 — read-only pre-check before applying migration 068. Nothing here writes.
BEGIN TRANSACTION READ ONLY;
-- 1. Expect 67.
SELECT max(schema_version) AS max_schema_version FROM public.operations;
-- 2. Expect three NULLs.
SELECT to_regclass('public.onboarding_drafts') AS onboarding_drafts,
       to_regclass('public.onboarding_draft_imports') AS onboarding_draft_imports,
       to_regclass('public.onboarding_draft_rows') AS onboarding_draft_rows;
-- 3. Expect zero rows: no page_count column yet.
SELECT column_name FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'onboarding_files' AND column_name = 'page_count';
-- 4. Expect zero rows: no pdf_page row without a parent or page (the new shape check would refuse it).
SELECT id FROM public.onboarding_files WHERE kind = 'pdf_page' AND (parent_id IS NULL OR page IS NULL);
ROLLBACK;
