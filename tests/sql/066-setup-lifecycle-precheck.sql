-- #437 P6f — read-only pre-check before applying migration 066 (guided-setup lifecycle).
-- Brief: session_briefs/ONBOARDING_SETUP_LIFECYCLE_066_SQL_2026-12-08.md "Pre-check". Nothing here writes.
BEGIN TRANSACTION READ ONLY;
-- 1. The number of rows the backfill will insert (put it on the apply card).
SELECT count(*) AS operations_to_backfill FROM public.operations;
-- 2. Expect 65.
SELECT max(schema_version) AS max_schema_version FROM public.operations;
-- 3. Expect three NULLs.
SELECT to_regclass('public.operation_setup') AS operation_setup,
       to_regclass('public.operation_setup_items') AS operation_setup_items,
       to_regclass('public.operation_setup_cutover') AS operation_setup_cutover;
-- 4. Expect the 065 list (15 actions).
SELECT pg_get_constraintdef(oid) AS audit_action_check FROM pg_constraint WHERE conname = 'connector_audit_events_action_check';
ROLLBACK;
