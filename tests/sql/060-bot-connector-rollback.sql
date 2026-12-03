-- §12.6 down script for migration 060 (#437 PR A). Not a migration file; never applied by the
-- client or the ledger. Run as postgres, one transaction, only if a §12.5 check fails.
-- Lossless only while no bot exists: it refuses when any bot member row or connection row exists.
-- Restores the 059 catalog: drops the 060 policies, triggers, 11 tables, functions and
-- connector_private; restores the three-role CHECK; replaces the 7 changed functions with their
-- 059 bodies (CREATE OR REPLACE keeps their grants); stamp back to 59.
-- Brief: session_briefs/BOT_CONNECTOR_060_2026-12-03.md §12.6.
BEGIN;

-- 1. Refuse while any bot or connection exists.
DO $refuse$
BEGIN
  IF EXISTS (SELECT 1 FROM public.operation_members WHERE role = 'bot') THEN
    RAISE EXCEPTION '060 rollback refused: a bot member row exists';
  END IF;
  IF to_regclass('public.connector_connections') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.connector_connections) THEN
    RAISE EXCEPTION '060 rollback refused: a connector_connections row exists';
  END IF;
END
$refuse$;

-- 2a. Policies.
-- >>> CONNECTOR GATE (separable; pending Tim's ack) >>>
DO $gate$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'connector_gate' LOOP
    EXECUTE format('DROP POLICY IF EXISTS connector_gate ON public.%I', t);
  END LOOP;
END
$gate$;
-- <<< END CONNECTOR GATE <<<
DROP POLICY IF EXISTS operations_no_bot_insert ON public.operations;
DROP POLICY IF EXISTS operations_no_bot_update ON public.operations;
DROP POLICY IF EXISTS operations_no_bot_delete ON public.operations;
DROP POLICY IF EXISTS operation_members_no_bot_insert ON public.operation_members;
DROP POLICY IF EXISTS operation_members_no_bot_update ON public.operation_members;
DROP POLICY IF EXISTS operation_members_no_bot_delete ON public.operation_members;
DO $assistant$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'assistant_no_bot' LOOP
    EXECUTE format('DROP POLICY IF EXISTS assistant_no_bot ON public.%I', t);
  END LOOP;
END
$assistant$;

-- 2b. Triggers.
DROP TRIGGER IF EXISTS operation_members_bot_pin ON public.operation_members;
DROP TRIGGER IF EXISTS operation_members_bot_insert_guard ON public.operation_members;
DROP TRIGGER IF EXISTS operation_members_connector_follow ON public.operation_members;
DO $triggers$
BEGIN
  IF to_regclass('public.connector_connections') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS connector_connections_no_delete ON public.connector_connections;
  END IF;
  IF to_regclass('public.connector_audit_events') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS connector_audit_events_no_update ON public.connector_audit_events;
    DROP TRIGGER IF EXISTS connector_audit_events_no_delete ON public.connector_audit_events;
  END IF;
  IF to_regclass('public.connector_capture_optin_log') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS connector_capture_optin_log_no_update ON public.connector_capture_optin_log;
    DROP TRIGGER IF EXISTS connector_capture_optin_log_no_delete ON public.connector_capture_optin_log;
  END IF;
  IF to_regclass('public.connector_capture_optins') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS connector_capture_optins_log ON public.connector_capture_optins;
  END IF;
END
$triggers$;

-- 2c. The 11 tables, reverse FK order.
DROP TABLE IF EXISTS public.connector_reviewers;
DROP TABLE IF EXISTS public.connector_capture_optin_log;
DROP TABLE IF EXISTS public.connector_capture_optins;
DROP TABLE IF EXISTS public.connector_weekly_summaries;
DROP TABLE IF EXISTS public.connector_gaps;
DROP TABLE IF EXISTS public.connector_writes;
DROP TABLE IF EXISTS public.connector_confirm_tokens;
DROP TABLE IF EXISTS public.connector_calls;
DROP TABLE IF EXISTS public.onboarding_sessions;
DROP TABLE IF EXISTS public.connector_audit_events;
DROP TABLE IF EXISTS public.connector_connections CASCADE;

-- 2d. Functions (connector_*, is_bot, bot_operation_id and the 060 trigger functions).
DROP FUNCTION IF EXISTS public.connector_retention_sweep(timestamptz);
DROP FUNCTION IF EXISTS public.connector_review_calls(uuid, timestamptz, timestamptz, integer);
DROP FUNCTION IF EXISTS public.connector_log_gap(uuid, text, text, text);
DROP FUNCTION IF EXISTS public.connector_log_writes(uuid, jsonb);
DROP FUNCTION IF EXISTS public.connector_finish_commit(uuid, text, jsonb);
DROP FUNCTION IF EXISTS public.connector_consume_confirm_token(uuid, text, text, text);
DROP FUNCTION IF EXISTS public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text);
DROP FUNCTION IF EXISTS public.connector_finish_call(uuid, text, jsonb, integer, text, text, integer);
DROP FUNCTION IF EXISTS public.connector_begin_call(text, text, text, text, text, jsonb, uuid);
DROP FUNCTION IF EXISTS public.connector_caller();
DROP FUNCTION IF EXISTS public.connector_shape(jsonb);
DROP FUNCTION IF EXISTS public.connector_refuse_change();
DROP FUNCTION IF EXISTS public.connector_capture_optin_log_write();
DROP FUNCTION IF EXISTS public.connector_member_follow();
DROP FUNCTION IF EXISTS public.guard_operation_member_bot_pin();
DROP FUNCTION IF EXISTS public.guard_operation_member_bot_insert();
DROP FUNCTION IF EXISTS public.bot_operation_id();
DROP FUNCTION IF EXISTS public.is_bot();
-- >>> CONNECTOR GATE (separable; pending Tim's ack) >>>
DROP FUNCTION IF EXISTS public.connector_gate_open();
-- 2e. The private schema.
DROP SCHEMA IF EXISTS connector_private CASCADE;
-- <<< END CONNECTOR GATE <<<

-- 3. Role CHECK back to three roles; bot shape and unique index gone.
ALTER TABLE public.operation_members DROP CONSTRAINT IF EXISTS operation_members_bot_shape;
DROP INDEX IF EXISTS public.operation_members_bot_user_unique;
ALTER TABLE public.operation_members DROP CONSTRAINT IF EXISTS operation_members_role_check;
ALTER TABLE public.operation_members ADD CONSTRAINT operation_members_role_check
  CHECK (role IN ('owner','admin','team_member'));

-- 4. The 7 replaced functions, 059 bodies (pre060 snapshot; = 057/040/041/056 on main).
CREATE OR REPLACE FUNCTION public.claim_invite_by_token(p_token uuid, p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'claim_invite_by_token: not authorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.operation_members
  SET user_id = p_user_id,
      accepted_at = now(),
      invite_token = NULL,
      updated_at = now()
  WHERE invite_token = p_token
    AND user_id IS NULL;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.claim_pending_invite(p_email text, p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'claim_pending_invite: not authorized' USING ERRCODE = '42501';
  END IF;
  IF lower(auth.jwt() ->> 'email') IS DISTINCT FROM lower(p_email) THEN
    RAISE EXCEPTION 'claim_pending_invite: not authorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.operation_members
  SET user_id = p_user_id,
      accepted_at = now(),
      invite_token = NULL,
      updated_at = now()
  WHERE email = p_email
    AND user_id IS NULL;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.assistant_restore_prepare(p_operation uuid)
 RETURNS TABLE(outcome text, fence_token uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE installed_token uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.operation_members WHERE operation_id = p_operation
    AND user_id = auth.uid() AND accepted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'restore-operation-membership-required' USING ERRCODE = '42501';
  END IF;
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'restore-read-committed-required';
  END IF;
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('gtho-assistant-restore:' || p_operation::text, 0)) THEN
    RAISE EXCEPTION 'restore-authority-check-unavailable' USING ERRCODE = '55P03';
  END IF;
  IF EXISTS (SELECT 1 FROM public.assistant_restore_fences WHERE operation_id = p_operation) THEN
    RETURN QUERY SELECT 'restore-in-progress'::text, NULL::uuid; RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.assistant_session_checkpoints WHERE operation_id = p_operation)
    OR EXISTS (SELECT 1 FROM public.assistant_execution_results WHERE operation_id = p_operation)
    OR EXISTS (SELECT 1 FROM public.assistant_session_locks WHERE operation_id = p_operation)
    OR EXISTS (SELECT 1 FROM public.assistant_billing_policies WHERE operation_id = p_operation)
    OR EXISTS (SELECT 1 FROM public.assistant_billing_reservations WHERE operation_id = p_operation)
    OR EXISTS (SELECT 1 FROM public.assistant_billing_usage WHERE operation_id = p_operation)
    OR EXISTS (SELECT 1 FROM public.assistant_billing_settlements WHERE operation_id = p_operation) THEN
    RETURN QUERY SELECT 'retained-authority'::text, NULL::uuid; RETURN;
  END IF;
  INSERT INTO public.assistant_restore_fences(operation_id) VALUES (p_operation)
    RETURNING assistant_restore_fences.fence_token INTO installed_token;
  RETURN QUERY SELECT 'prepared'::text, installed_token;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.assistant_restore_finish(p_operation uuid, p_fence_token uuid)
 RETURNS TABLE(outcome text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.operation_members WHERE operation_id = p_operation
    AND user_id = auth.uid() AND accepted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'restore-operation-membership-required' USING ERRCODE = '42501';
  END IF;
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'restore-read-committed-required';
  END IF;
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('gtho-assistant-restore:' || p_operation::text, 0)) THEN
    RAISE EXCEPTION 'restore-authority-check-unavailable' USING ERRCODE = '55P03';
  END IF;
  DELETE FROM public.assistant_restore_fences WHERE operation_id = p_operation AND fence_token = p_fence_token;
  IF FOUND THEN RETURN QUERY SELECT 'finished'::text;
  ELSE RETURN QUERY SELECT 'token-mismatch'::text; END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.assistant_restore_abort(p_operation uuid, p_fence_token uuid)
 RETURNS TABLE(outcome text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.operation_members WHERE operation_id = p_operation
    AND user_id = auth.uid() AND accepted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'restore-operation-membership-required' USING ERRCODE = '42501';
  END IF;
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'restore-read-committed-required';
  END IF;
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('gtho-assistant-restore:' || p_operation::text, 0)) THEN
    RAISE EXCEPTION 'restore-authority-check-unavailable' USING ERRCODE = '55P03';
  END IF;
  DELETE FROM public.assistant_restore_fences WHERE operation_id = p_operation AND fence_token = p_fence_token;
  IF FOUND THEN RETURN QUERY SELECT 'aborted'::text;
  ELSE RETURN QUERY SELECT 'token-mismatch'::text; END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.assistant_discard_empty_start(p_operation uuid, p_conversation uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  locked_id uuid;
BEGIN
  IF p_operation IS NULL OR p_conversation IS NULL THEN
    RAISE EXCEPTION 'discard-empty-args-required';
  END IF;

  -- Always require a JWT user; no service_role / null-uid bypass.
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'discard-empty-auth-required' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.operation_members
    WHERE operation_id = p_operation
      AND user_id = (SELECT auth.uid())
      AND accepted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'discard-empty-membership-required' USING ERRCODE = '42501';
  END IF;

  -- Upfront restore-fence admission (same helper as other assistant writers).
  PERFORM public.assistant_assert_restore_unfenced(p_operation);

  -- Serialize on the conversation row (or no-op if already gone).
  SELECT c.id INTO locked_id
  FROM public.assistant_conversations c
  WHERE c.operation_id = p_operation AND c.id = p_conversation
  FOR UPDATE;
  IF locked_id IS NULL THEN
    RETURN 'discarded';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.assistant_transcript_turns
    WHERE operation_id = p_operation AND conversation_id = p_conversation
  ) THEN
    RAISE EXCEPTION 'discard-empty-refused-turns-exist';
  END IF;

  -- Never touch assistant_billing_* tables.
  -- Consent first: assistant_testing_consents FK is NO ACTION on conversation.
  DELETE FROM public.assistant_testing_consents
    WHERE operation_id = p_operation AND conversation_id = p_conversation;
  DELETE FROM public.voice_entry_attempts
    WHERE operation_id = p_operation AND conversation_id = p_conversation;
  DELETE FROM public.assistant_session_checkpoints
    WHERE operation_id = p_operation AND conversation_id = p_conversation;
  DELETE FROM public.assistant_session_locks
    WHERE operation_id = p_operation AND conversation_ref = p_conversation::text;
  DELETE FROM public.assistant_conversations
    WHERE operation_id = p_operation AND id = p_conversation;

  RETURN 'discarded';
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_operation_member_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_admin boolean;
  v_owner boolean;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF NEW.operation_id IS DISTINCT FROM OLD.operation_id THEN
    RAISE EXCEPTION 'operation_members: operation_id cannot change' USING ERRCODE = '42501';
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at THEN
    RAISE EXCEPTION 'operation_members: user_id and accepted_at are set only by the invite claim' USING ERRCODE = '42501';
  END IF;

  v_admin := public.is_operation_admin(OLD.operation_id);
  v_owner := public.is_operation_owner(OLD.operation_id);

  IF NOT v_admin THEN
    -- RLS already limits a non-admin to their own row; only profile fields may change.
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.is_dev IS DISTINCT FROM OLD.is_dev
       OR NEW.invite_token IS DISTINCT FROM OLD.invite_token
       OR NEW.invited_at IS DISTINCT FROM OLD.invited_at THEN
      RAISE EXCEPTION 'operation_members: only an owner or admin can change role, dev access or invites' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- Owner is never granted or removed from the app (no transfer flow exists).
  IF NEW.role IS DISTINCT FROM OLD.role AND (OLD.role = 'owner' OR NEW.role = 'owner') THEN
    RAISE EXCEPTION 'operation_members: the owner role cannot be granted or removed here' USING ERRCODE = '42501';
  END IF;

  -- An admin can't change an owner's row (an unchanged replay, updated_at only, is allowed).
  IF NOT v_owner AND OLD.role = 'owner'
     AND (NEW.display_name, NEW.email, NEW.phone, NEW.role, NEW.is_dev, NEW.invite_token, NEW.invited_at)
         IS DISTINCT FROM
         (OLD.display_name, OLD.email, OLD.phone, OLD.role, OLD.is_dev, OLD.invite_token, OLD.invited_at) THEN
    RAISE EXCEPTION 'operation_members: an admin cannot change the owner' USING ERRCODE = '42501';
  END IF;

  -- Invite links belong to pending rows only (Regenerate).
  IF NEW.invite_token IS DISTINCT FROM OLD.invite_token AND OLD.user_id IS NOT NULL THEN
    RAISE EXCEPTION 'operation_members: an accepted member has no invite link' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$
;

-- 5. Stamp.
UPDATE public.operations SET schema_version = 59;

COMMIT;
