-- Read-only pre-check for migration 065 (#437 PR D). Not a migration file. Run on the target
-- database right after the verified backup step and before applying 065 (§13 ruling 9,
-- 2026-12-06 8:55 PM ET). It only reads: the whole script runs in a READ ONLY transaction and
-- ends with ROLLBACK.
-- Result 1 (one row): counts of existing rows that the CHECKs 065 adds would reject (each must be
-- 0), whether any 065 object already exists (each must be false), the CHECK definitions in place
-- now (must be the 060 / 064 ones), and in-flight confirm tokens (informational).
-- Result 2: every confirm token or connector call that would fail, for the Tim card to list.
-- If any count is non-zero, stop: Tim decides (for example, deleting expired tokens) before the
-- apply. Brief: session_briefs/ONBOARDING_PR_D_2026-12-06.md §12 and §13.
BEGIN TRANSACTION READ ONLY;

SELECT
  (SELECT count(*) FROM public.connector_confirm_tokens t
    WHERE NOT (t.row_count BETWEEN 1 AND 200 OR (t.tool = 'bulk_insert' AND t.row_count BETWEEN 1 AND 400)))
    AS tokens_failing_row_count_check,
  (SELECT count(*) FROM public.connector_confirm_tokens t
    WHERE t.payload IS NOT NULL AND octet_length(t.payload::text) > 262144
      AND NOT (t.tool = 'bulk_insert' AND octet_length(t.payload::text) <= 1048576))
    AS tokens_failing_payload_check,
  (SELECT count(*) FROM public.connector_calls c
    WHERE octet_length(c.args::text) > 262144
      AND NOT (c.tool = 'bulk_insert' AND octet_length(c.args::text) <= 1048576))
    AS calls_failing_args_check,
  EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'connector_confirm_tokens' AND column_name = 'source_document')
    AS already_has_source_document,
  EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = 'assistant_conversations' AND column_name = 'session_id')
    AS already_has_session_id,
  EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND policyname = 'connector_onboarding_live')
    AS already_has_onboarding_live_policy,
  EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND p.proname IN ('connector_session_live', 'connector_commit_token', 'assistant_conversation_is_onboarding', 'connector_preview_page'))
    AS already_has_065_functions,
  (SELECT max(schema_version) FROM public.operations) AS max_schema_version,
  (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
    WHERE c.conrelid = 'public.connector_confirm_tokens'::regclass AND c.conname = 'connector_confirm_tokens_row_count_check')
    AS current_row_count_check,
  (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
    WHERE c.conrelid = 'public.connector_confirm_tokens'::regclass AND c.conname = 'connector_confirm_tokens_payload_check')
    AS current_payload_check,
  (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
    WHERE c.conrelid = 'public.connector_calls'::regclass AND c.conname = 'connector_calls_args_check')
    AS current_args_check,
  (SELECT count(*) FROM public.connector_confirm_tokens t WHERE t.consumed_at IS NULL AND t.expires_at > now())
    AS tokens_unconsumed_unexpired_now,
  -- §15 ruling 1f: expected 0 (no onboarding reservation can exist before 065).
  (SELECT count(*) FROM public.assistant_billing_reservations WHERE purpose = 'onboarding')
    AS onboarding_reservations_expect_0;

SELECT 'connector_confirm_tokens' AS source, t.id, t.tool, t.row_count,
       octet_length(t.payload::text) AS bytes, t.created_at, t.expires_at, t.consumed_at, t.commit_status
  FROM public.connector_confirm_tokens t
 WHERE NOT (t.row_count BETWEEN 1 AND 200 OR (t.tool = 'bulk_insert' AND t.row_count BETWEEN 1 AND 400))
    OR (t.payload IS NOT NULL AND octet_length(t.payload::text) > 262144
        AND NOT (t.tool = 'bulk_insert' AND octet_length(t.payload::text) <= 1048576))
UNION ALL
SELECT 'connector_calls', c.id, c.tool, NULL, octet_length(c.args::text), c.created_at, NULL, NULL, c.status
  FROM public.connector_calls c
 WHERE octet_length(c.args::text) > 262144
   AND NOT (c.tool = 'bulk_insert' AND octet_length(c.args::text) <= 1048576)
 ORDER BY 1, 6;

ROLLBACK;
