-- #437 PR D Phase 2 D3a — read-only pre-check before applying migration 067. Nothing here writes.
BEGIN TRANSACTION READ ONLY;
-- 1. Expect 66.
SELECT max(schema_version) AS max_schema_version FROM public.operations;
-- 2. Expect two NULLs.
SELECT to_regclass('public.onboarding_files') AS onboarding_files,
       to_regclass('public.onboarding_file_mappings') AS onboarding_file_mappings;
-- 3. Expect zero rows (no bucket yet).
SELECT id, public FROM storage.buckets WHERE id = 'onboarding-documents';
-- 4. Expect zero rows (columns not there yet).
SELECT column_name FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'operation_setup' AND column_name LIKE 'upload_notice_%';
ROLLBACK;
