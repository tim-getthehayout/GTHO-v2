-- Down script for migration 065 (#437 PR D). Not a migration file; never applied by the client
-- or the ledger. Run as postgres, one transaction, only if a post-apply check fails.
-- Restores the 064 catalog: 064 connector_can_save / issue (8-argument) / consume / log_writes / apply_rows
-- bodies, the 060 / 064 CHECKs, drops the onboarding-live and transcript policies, the new
-- functions and columns, and puts the stamp back to 64.
-- Refuses while an unexpired unconsumed confirm token exists, and while any row exists that the
-- 064 CHECKs would reject (a bulk_insert token or call). onboarding transcripts lose their
-- session_id link; the rollback refuses while any conversation carries one.
-- Brief: session_briefs/ONBOARDING_PR_D_2026-12-06.md §3.6 / §9 and Design's S0 rulings.
BEGIN;

DO $refuse$
BEGIN
  IF EXISTS (SELECT 1 FROM public.connector_confirm_tokens WHERE consumed_at IS NULL AND expires_at > now()) THEN
    RAISE EXCEPTION '065 rollback: an unexpired unconsumed confirm token exists';
  END IF;
  IF EXISTS (SELECT 1 FROM public.connector_confirm_tokens
             WHERE row_count > 200 OR octet_length(payload::text) > 262144) THEN
    RAISE EXCEPTION '065 rollback: a confirm token is over the 064 caps (bulk_insert)';
  END IF;
  IF EXISTS (SELECT 1 FROM public.connector_calls WHERE octet_length(args::text) > 262144) THEN
    RAISE EXCEPTION '065 rollback: a connector call is over the 064 args cap (bulk_insert)';
  END IF;
  IF EXISTS (SELECT 1 FROM public.connector_audit_events WHERE action = 'onboarding_extended') THEN
    RAISE EXCEPTION '065 rollback: an onboarding_extended audit row exists (the 064 CHECK would reject it)';
  END IF;
  IF EXISTS (SELECT 1 FROM public.assistant_conversations WHERE session_id IS NOT NULL) THEN
    RAISE EXCEPTION '065 rollback: an onboarding conversation exists (session_id is set)';
  END IF;
END
$refuse$;

-- >>> CONNECTOR ONBOARDING LIVE >>>
DO $live$
DECLARE
  t text;
BEGIN
  FOR t IN
    SELECT DISTINCT tablename FROM pg_policies
    WHERE schemaname = 'public' AND policyname = 'connector_onboarding_live'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS connector_onboarding_live ON public.%I', t);
  END LOOP;
END
$live$;
-- <<< END CONNECTOR ONBOARDING LIVE <<<

DROP POLICY IF EXISTS assistant_conversations_onboarding_owner_select ON public.assistant_conversations;
DROP POLICY IF EXISTS assistant_conversations_onboarding_owner_insert ON public.assistant_conversations;
DROP POLICY IF EXISTS assistant_conversations_onboarding_owner_update ON public.assistant_conversations;
DROP POLICY IF EXISTS assistant_conversations_onboarding_owner_delete ON public.assistant_conversations;
DROP POLICY IF EXISTS assistant_transcript_turns_onboarding_owner_select ON public.assistant_transcript_turns;
DROP POLICY IF EXISTS assistant_transcript_turns_onboarding_owner_insert ON public.assistant_transcript_turns;
DROP POLICY IF EXISTS assistant_transcript_turns_onboarding_owner_update ON public.assistant_transcript_turns;
DROP POLICY IF EXISTS assistant_transcript_turns_onboarding_owner_delete ON public.assistant_transcript_turns;
DROP FUNCTION IF EXISTS public.assistant_conversation_is_onboarding(uuid, uuid);
DROP FUNCTION IF EXISTS public.connector_preview_page(text, integer);
ALTER TABLE public.connector_audit_events
  DROP CONSTRAINT IF EXISTS connector_audit_events_action_check;
ALTER TABLE public.connector_audit_events
  ADD CONSTRAINT connector_audit_events_action_check
  CHECK (action IN (
    'provision','reuse','approve','approve_failed','refused','disconnect','auth_revoked',
    'owner_left','member_removed','onboarding_start','onboarding_end','onboarding_expired',
    'access_changed','assignee_left'));
DROP INDEX IF EXISTS public.assistant_conversations_session_id_idx;
ALTER TABLE public.assistant_conversations DROP COLUMN IF EXISTS session_id;

-- 064 connector_apply_rows (bulk_insert removed).
CREATE OR REPLACE FUNCTION public.connector_apply_rows(
  p_commit_call_id uuid, p_op text, p_table text, p_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_denied constant text[] := ARRAY[
    'operations', 'operation_members', 'user_preferences', 'release_notes',
    'connector_connections', 'connector_audit_events', 'connector_confirm_tokens',
    'connector_calls', 'connector_writes', 'connector_gaps', 'connector_weekly_summaries',
    'connector_capture_optins', 'connector_capture_optin_log', 'connector_reviewers',
    'onboarding_sessions',
    'assistant_billing_policies', 'assistant_billing_reservations', 'assistant_billing_settlements',
    'assistant_billing_usage', 'assistant_conversations', 'assistant_execution_results',
    'assistant_field_mappings', 'assistant_proposal_revisions', 'assistant_proposals',
    'assistant_restore_fences', 'assistant_review_cards', 'assistant_review_confirmations',
    'assistant_session_checkpoints', 'assistant_session_locks', 'assistant_testing_audio',
    'assistant_testing_consents', 'assistant_transcript_turns', 'app_logs'
  ];
  v_op_id   uuid;
  v_reg     regclass;
  v_table   text;
  v_n       integer;
  v_i       integer;
  v_row     jsonb;
  v_id      uuid;
  v_before  jsonb;
  v_after   jsonb;
  v_locked  jsonb;
  v_ids     uuid[] := ARRAY[]::uuid[];
  v_log     jsonb := '[]'::jsonb;
  v_cols    text[];
  v_set     text;
  v_changed text[];
  v_col     text;
  v_log_op  text;
  v_ins     text;
  v_sel     text;
  v_touched integer;
BEGIN
  IF NOT public.connector_can_save() THEN
    RAISE EXCEPTION 'look-only' USING ERRCODE = '42501';
  END IF;
  IF public.connector_restore_in_progress() THEN
    RAISE EXCEPTION 'restore-in-progress' USING ERRCODE = 'P0001';
  END IF;
  IF p_op IS NULL OR p_op NOT IN ('insert', 'update', 'archive') THEN
    RAISE EXCEPTION 'connector_apply_rows: op must be insert, update or archive' USING ERRCODE = '22023';
  END IF;
  IF p_table IS NULL OR p_table !~ '^[a-z][a-z0-9_]*$' OR p_table = ANY (v_denied) THEN
    RAISE EXCEPTION 'connector_apply_rows: table is not allowed' USING ERRCODE = '42501';
  END IF;
  v_reg := to_regclass(format('public.%I', p_table));
  IF v_reg IS NULL OR NOT EXISTS (
       SELECT 1 FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE c.oid = v_reg AND n.nspname = 'public' AND c.relkind = 'r') THEN
    RAISE EXCEPTION 'connector_apply_rows: table is not allowed' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_attribute a
       WHERE a.attrelid = v_reg AND a.attname = 'operation_id' AND a.attnum > 0 AND NOT a.attisdropped) THEN
    RAISE EXCEPTION 'connector_apply_rows: table is not allowed' USING ERRCODE = '42501';
  END IF;
  v_table := p_table;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array'
     OR jsonb_array_length(p_rows) < 1 OR jsonb_array_length(p_rows) > 200 THEN
    RAISE EXCEPTION 'connector_apply_rows: rows must be an array of 1 to 200 entries' USING ERRCODE = '22023';
  END IF;
  v_op_id := public.bot_operation_id();
  IF v_op_id IS NULL THEN
    RAISE EXCEPTION 'one-farm-per-account' USING ERRCODE = '42501';
  END IF;

  v_n := jsonb_array_length(p_rows);
  FOR v_i IN 0 .. v_n - 1 LOOP
    v_row := p_rows -> v_i;
    v_id := COALESCE((v_row ->> 'id')::uuid, (v_row -> 'after' ->> 'id')::uuid);
    v_before := NULLIF(v_row -> 'before', 'null'::jsonb);
    v_after := v_row -> 'after';
    IF v_after IS NULL OR jsonb_typeof(v_after) <> 'object' THEN
      RAISE EXCEPTION 'connector_apply_rows: each row needs an after object' USING ERRCODE = '22023';
    END IF;
    IF v_after ? 'operation_id'
       AND (v_after ->> 'operation_id') IS DISTINCT FROM v_op_id::text THEN
      RAISE EXCEPTION 'connector_apply_rows: operation_id is not this farm''s' USING ERRCODE = '42501';
    END IF;
    v_after := v_after || jsonb_build_object('operation_id', v_op_id);
    IF v_id IS NOT NULL THEN
      v_after := v_after || jsonb_build_object('id', v_id);
    END IF;

    SELECT COALESCE(array_agg(k), ARRAY[]::text[])
      INTO v_cols
      FROM jsonb_object_keys(v_after) k
     WHERE EXISTS (
       SELECT 1 FROM pg_attribute a
       WHERE a.attrelid = v_reg AND a.attname = k AND a.attnum > 0 AND NOT a.attisdropped);

    IF p_op = 'insert' THEN
      IF v_cols IS NULL OR array_length(v_cols, 1) IS NULL THEN
        RAISE EXCEPTION 'connector_apply_rows: insert row has no columns' USING ERRCODE = '22023';
      END IF;
      SELECT string_agg(format('%I', c), ', '), string_agg(format('r.%I', c), ', ')
        INTO v_ins, v_sel
        FROM unnest(v_cols) c;
      EXECUTE format(
        'INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1) r RETURNING id',
        v_table, v_ins, v_sel, v_table)
        USING v_after INTO v_id;
      v_log_op := 'create';
      v_log := v_log || jsonb_build_array(jsonb_build_object(
        'entity', v_table, 'row_id', v_id, 'op', v_log_op, 'before', NULL, 'after', v_after));
      v_ids := array_append(v_ids, v_id);
    ELSE
      IF v_id IS NULL THEN
        RAISE EXCEPTION 'connector_apply_rows: update and archive need a row id' USING ERRCODE = '22023';
      END IF;
      IF v_before IS NULL OR jsonb_typeof(v_before) <> 'object' THEN
        RAISE EXCEPTION 'connector_apply_rows: update and archive need a before object' USING ERRCODE = '22023';
      END IF;
      EXECUTE format(
        'SELECT to_jsonb(t) FROM public.%I t WHERE t.id = $1 FOR UPDATE',
        v_table)
        USING v_id INTO v_locked;
      IF v_locked IS NULL THEN
        RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
      END IF;
      IF (v_locked ->> 'operation_id') IS DISTINCT FROM v_op_id::text THEN
        RAISE EXCEPTION 'connector_apply_rows: operation_id is not this farm''s' USING ERRCODE = '42501';
      END IF;
      -- Per-key compare (not jsonb @>, which is a subset test and misses
      -- extra keys inside jsonb columns such as locations.geojson).
      -- Only keys present in the preview snapshot are compared, so columns
      -- the preview did not load do not false-conflict with to_jsonb(row).
      IF EXISTS (
        SELECT 1
          FROM jsonb_object_keys(v_before) k
         WHERE (v_locked -> k) IS DISTINCT FROM (v_before -> k)
      ) THEN
        RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
      END IF;

      v_changed := ARRAY[]::text[];
      FOR v_col IN SELECT key FROM jsonb_each(v_after) LOOP
        IF v_col IN ('id', 'operation_id') THEN
          CONTINUE;
        END IF;
        IF NOT EXISTS (
             SELECT 1 FROM pg_attribute a
             WHERE a.attrelid = v_reg AND a.attname = v_col AND a.attnum > 0 AND NOT a.attisdropped) THEN
          RAISE EXCEPTION 'connector_apply_rows: column is not allowed' USING ERRCODE = '42501';
        END IF;
        IF (v_after -> v_col) IS DISTINCT FROM (v_locked -> v_col) THEN
          v_changed := array_append(v_changed, v_col);
        END IF;
      END LOOP;

      IF p_op = 'archive' THEN
        FOREACH v_col IN ARRAY COALESCE(v_changed, ARRAY[]::text[]) LOOP
          IF v_col NOT IN ('archived', 'archived_at', 'deleted_at', 'updated_at') THEN
            RAISE EXCEPTION 'connector_apply_rows: archive may only change archive columns' USING ERRCODE = '22023';
          END IF;
        END LOOP;
        v_log_op := 'archive';
      ELSE
        v_log_op := 'update';
      END IF;

      IF v_changed IS NOT NULL AND array_length(v_changed, 1) IS NOT NULL THEN
        SELECT string_agg(format('%I = r.%I', c, c), ', ') INTO v_set FROM unnest(v_changed) c;
        EXECUTE format(
          'UPDATE public.%I t SET %s FROM jsonb_populate_record(NULL::public.%I, $1) r WHERE t.id = $2 AND t.operation_id = $3',
          v_table, v_set, v_table)
          USING v_after, v_id, v_op_id;
        GET DIAGNOSTICS v_touched = ROW_COUNT;
        IF v_touched = 0 THEN
          RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
        END IF;
      END IF;
      v_log := v_log || jsonb_build_array(jsonb_build_object(
        'entity', v_table, 'row_id', v_id, 'op', v_log_op, 'before', v_before, 'after', v_after));
      v_ids := array_append(v_ids, v_id);
    END IF;
  END LOOP;

  PERFORM public.connector_log_writes(p_commit_call_id, v_log);
  RETURN jsonb_build_object('row_count', coalesce(array_length(v_ids, 1), 0), 'ids', to_jsonb(v_ids));
END;
$$;
REVOKE ALL ON FUNCTION public.connector_apply_rows(uuid, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_apply_rows(uuid, text, text, jsonb) TO authenticated;

-- 064 connector_log_writes.
CREATE OR REPLACE FUNCTION public.connector_log_writes(p_call_id uuid, p_rows jsonb)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn  public.connector_connections;
  v_call  public.connector_calls;
  v_count integer;
  v_key   text;
BEGIN
  v_conn := public.connector_caller();
  SELECT c.* INTO v_call FROM public.connector_calls c
  WHERE c.id = p_call_id AND c.connection_id = v_conn.id AND c.actor_user_id = auth.uid()
    AND c.tool IN ('commit','undo','bulk_insert') AND c.created_at > now() - interval '5 minutes';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'connector_log_writes: call is not open for this assistant' USING ERRCODE = '42501';
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 200 THEN
    RAISE EXCEPTION 'connector_log_writes: rows must be an array of at most 200 entries' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.connector_writes (
    call_id, operation_id, connection_id, onboarding_session_id, source_document, entity, row_id, op, "before", "after")
  SELECT v_call.id, v_call.operation_id, v_call.connection_id, v_call.onboarding_session_id,
         r ->> 'source_document', r ->> 'entity', (r ->> 'row_id')::uuid, r ->> 'op',
         NULLIF(r -> 'before', 'null'::jsonb), r -> 'after'
  FROM jsonb_array_elements(p_rows) r;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  IF v_call.workflow_key IS NULL THEN
    SELECT CASE
      WHEN EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_rows) r
        WHERE r ->> 'entity' = 'event_paddock_windows' AND r ->> 'op' IN ('create','update'))
        THEN 'move_close'
      WHEN EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_rows) r
        WHERE r ->> 'entity' = 'event_feed_checks' AND r ->> 'op' = 'create')
        THEN 'feed_check'
      WHEN EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_rows) r
        WHERE r ->> 'entity' = 'event_feed_entries' AND r ->> 'op' = 'create')
        THEN 'delivery'
      ELSE NULL
    END INTO v_key;
    IF v_key IS NOT NULL THEN
      UPDATE public.connector_calls c SET workflow_key = v_key
      WHERE c.id = v_call.id AND c.workflow_key IS NULL;
    END IF;
  END IF;

  RETURN v_count;
END;
$$;

-- 5. Atomic apply (G4). SECURITY INVOKER so every RLS policy, the connector gate and every
--    table trigger apply to the bot exactly as for a direct write. No delete operation (Dl=A).

DROP FUNCTION IF EXISTS public.connector_commit_token(uuid);

-- 064 connector_issue_confirm_token (8 arguments).
DROP FUNCTION IF EXISTS public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text, jsonb, text, jsonb);
DROP FUNCTION IF EXISTS public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text, jsonb, text);
CREATE OR REPLACE FUNCTION public.connector_issue_confirm_token(
  p_preview_call_id uuid, p_tool text, p_target_table text, p_payload_hash text,
  p_read_versions jsonb, p_row_count integer, p_label text, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn    public.connector_connections;
  v_token   text;
  v_id      uuid;
  v_expires timestamptz;
BEGIN
  v_conn := public.connector_caller();
  IF NOT public.connector_can_save() THEN
    RAISE EXCEPTION 'look-only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.connector_calls c
    WHERE c.id = p_preview_call_id AND c.connection_id = v_conn.id
      AND c.actor_user_id = auth.uid() AND c.status = 'started') THEN
    RAISE EXCEPTION 'connector_issue_confirm_token: preview call is not open for this assistant' USING ERRCODE = '42501';
  END IF;
  v_token := 'gtc_' || rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  INSERT INTO public.connector_confirm_tokens (
    operation_id, connection_id, actor_user_id, preview_call_id, tool, target_table, payload_hash,
    token_hash, token_hint, label, row_count, read_versions, payload, expires_at)
  VALUES (
    v_conn.operation_id, v_conn.id, auth.uid(), p_preview_call_id, p_tool, p_target_table, p_payload_hash,
    encode(extensions.digest(v_token, 'sha256'), 'hex'), substr(v_token, 5, 8), p_label, p_row_count,
    COALESCE(p_read_versions, '{}'::jsonb), p_payload, now() + interval '10 minutes')
  RETURNING id, expires_at INTO v_id, v_expires;
  RETURN jsonb_build_object('token', v_token, 'token_id', v_id, 'token_hint', substr(v_token, 5, 8), 'expires_at', v_expires);
END;
$$;
REVOKE ALL ON FUNCTION public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text, jsonb) TO authenticated;

-- 064 connector_consume_confirm_token (found by the token only).
CREATE OR REPLACE FUNCTION public.connector_consume_confirm_token(
  p_commit_call_id uuid, p_token text, p_idempotency_key text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn public.connector_connections;
  v_tok  public.connector_confirm_tokens;
BEGIN
  v_conn := public.connector_caller();
  IF NOT EXISTS (
    SELECT 1 FROM public.connector_calls c
    WHERE c.id = p_commit_call_id AND c.connection_id = v_conn.id AND c.actor_user_id = auth.uid()) THEN
    RAISE EXCEPTION 'connector_consume_confirm_token: commit call is not this assistant''s' USING ERRCODE = '42501';
  END IF;

  SELECT t.* INTO v_tok FROM public.connector_confirm_tokens t
  WHERE t.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
  FOR UPDATE;
  IF NOT FOUND OR v_tok.connection_id IS DISTINCT FROM v_conn.id THEN
    RETURN jsonb_build_object('status', 'not_found', 'token_id', NULL, 'tool', NULL, 'target_table', NULL,
                              'payload', NULL, 'payload_hash', NULL, 'read_versions', NULL, 'commit_result', NULL);
  END IF;
  IF v_tok.consumed_at IS NULL AND now() >= v_tok.expires_at THEN
    RETURN jsonb_build_object('status', 'expired', 'token_id', v_tok.id, 'tool', NULL, 'target_table', NULL,
                              'payload', NULL, 'payload_hash', NULL, 'read_versions', NULL, 'commit_result', NULL);
  END IF;

  IF v_tok.consumed_at IS NULL THEN
    UPDATE public.connector_confirm_tokens t
    SET consumed_at = now(), idempotency_key = p_idempotency_key, commit_call_id = p_commit_call_id, commit_status = 'pending'
    WHERE t.id = v_tok.id;
    UPDATE public.connector_calls c
    SET preview_call_id = v_tok.preview_call_id
    WHERE c.id = p_commit_call_id AND c.preview_call_id IS NULL;
    RETURN jsonb_build_object('status', 'ok', 'token_id', v_tok.id, 'tool', v_tok.tool, 'target_table', v_tok.target_table,
                              'payload', v_tok.payload, 'payload_hash', v_tok.payload_hash,
                              'read_versions', v_tok.read_versions, 'commit_result', NULL);
  END IF;

  IF p_idempotency_key IS NOT DISTINCT FROM v_tok.idempotency_key THEN
    IF v_tok.commit_status = 'committed' THEN
      RETURN jsonb_build_object('status', 'replay', 'token_id', v_tok.id, 'tool', v_tok.tool, 'target_table', v_tok.target_table,
                                'payload', v_tok.payload, 'payload_hash', v_tok.payload_hash,
                                'read_versions', v_tok.read_versions, 'commit_result', v_tok.commit_result);
    END IF;
    IF v_tok.commit_status = 'failed'
       OR (v_tok.commit_status = 'pending' AND v_tok.consumed_at < now() - interval '60 seconds') THEN
      UPDATE public.connector_confirm_tokens t
      SET commit_call_id = p_commit_call_id, commit_status = 'pending'
      WHERE t.id = v_tok.id;
      UPDATE public.connector_calls c
      SET preview_call_id = v_tok.preview_call_id
      WHERE c.id = p_commit_call_id AND c.preview_call_id IS NULL;
      RETURN jsonb_build_object('status', 'ok', 'token_id', v_tok.id, 'tool', v_tok.tool, 'target_table', v_tok.target_table,
                                'payload', v_tok.payload, 'payload_hash', v_tok.payload_hash,
                                'read_versions', v_tok.read_versions, 'commit_result', NULL);
    END IF;
  END IF;

  RETURN jsonb_build_object('status', 'used', 'token_id', v_tok.id, 'tool', NULL, 'target_table', NULL,
                            'payload', NULL, 'payload_hash', NULL, 'read_versions', NULL, 'commit_result', NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.connector_consume_confirm_token(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_consume_confirm_token(uuid, text, text) TO authenticated;

-- 064 connector_can_save.
CREATE OR REPLACE FUNCTION public.connector_can_save()
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_op  uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_bot() THEN
    RETURN false;
  END IF;
  IF NOT public.connector_gate_open() THEN
    RETURN false;
  END IF;
  v_op := public.bot_operation_id();
  IF v_op IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.connector_connections c
    WHERE c.bot_user_id = v_uid
      AND c.operation_id = v_op
      AND c.revoked_at IS NULL
      AND c.access_level = 'can_save');
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.connector_can_save() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_can_save() TO authenticated;

DROP FUNCTION IF EXISTS public.connector_session_live();

DROP INDEX IF EXISTS public.connector_confirm_tokens_preview_handle_hash_key;
ALTER TABLE public.connector_confirm_tokens DROP CONSTRAINT IF EXISTS connector_confirm_tokens_preview_markers_check;
ALTER TABLE public.connector_confirm_tokens DROP CONSTRAINT IF EXISTS connector_confirm_tokens_preview_handle_hash_check;
ALTER TABLE public.connector_confirm_tokens DROP COLUMN IF EXISTS preview_markers;
ALTER TABLE public.connector_confirm_tokens DROP COLUMN IF EXISTS preview_handle_hash;
ALTER TABLE public.connector_confirm_tokens DROP CONSTRAINT IF EXISTS connector_confirm_tokens_source_document_check;
ALTER TABLE public.connector_confirm_tokens DROP COLUMN IF EXISTS source_document;
ALTER TABLE public.connector_calls DROP CONSTRAINT IF EXISTS connector_calls_args_check;
ALTER TABLE public.connector_calls ADD CONSTRAINT connector_calls_args_check
  CHECK (octet_length(args::text) <= 262144);
ALTER TABLE public.connector_confirm_tokens DROP CONSTRAINT IF EXISTS connector_confirm_tokens_payload_check;
ALTER TABLE public.connector_confirm_tokens ADD CONSTRAINT connector_confirm_tokens_payload_check
  CHECK (payload IS NULL OR octet_length(payload::text) <= 262144);
ALTER TABLE public.connector_confirm_tokens DROP CONSTRAINT IF EXISTS connector_confirm_tokens_row_count_check;
ALTER TABLE public.connector_confirm_tokens ADD CONSTRAINT connector_confirm_tokens_row_count_check
  CHECK (row_count BETWEEN 1 AND 200);

-- 065 §11 (§15 ruling 1): restore the 040 entry reserve body; drop the onboarding reserve, the
-- monthly count and the onboarding index. Onboarding reservations, if any, stay as history.
DROP INDEX IF EXISTS public.assistant_billing_reservations_onboarding_idx;
DROP FUNCTION IF EXISTS public.assistant_onboarding_month_requests(text);
DROP FUNCTION IF EXISTS public.assistant_onboarding_reserve(uuid, uuid, text, integer, integer, integer);
-- 040 assistant_billing_reserve (verbatim body).
CREATE OR REPLACE FUNCTION public.assistant_billing_reserve(p_operation uuid, p_purpose text, p_request text, p_kind text)
RETURNS SETOF assistant_billing_reservations LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE policy assistant_billing_policies; existing assistant_billing_reservations;
  monthly_start timestamptz; used_requests bigint; used_audio numeric; rate_count bigint;
BEGIN
  PERFORM public.assistant_assert_restore_unfenced(p_operation);
  INSERT INTO assistant_billing_policies (operation_id, billing_timezone) SELECT id, timezone FROM operations WHERE id = p_operation ON CONFLICT (operation_id) DO NOTHING;
  SELECT * INTO policy FROM assistant_billing_policies WHERE operation_id = p_operation FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'billing-policy-required'; END IF;
  SELECT * INTO existing FROM assistant_billing_reservations WHERE operation_id = p_operation AND request_ref = p_request;
  -- A replayed reservation is not a second grant of provider access.
  IF FOUND THEN
    IF p_kind = 'settlement' AND existing.kind = 'settlement' AND existing.purpose = p_purpose THEN RETURN NEXT existing; RETURN; END IF;
    RAISE EXCEPTION 'billing-request-already-reserved';
  END IF;
  IF p_kind NOT IN ('request','settlement') THEN RAISE EXCEPTION 'invalid-reservation-kind'; END IF;
  IF p_kind = 'request' THEN
    IF policy.billing_timezone IS NULL THEN RAISE EXCEPTION 'billing-calendar-timezone-required'; END IF;
    monthly_start := date_trunc('month', now() AT TIME ZONE policy.billing_timezone) AT TIME ZONE policy.billing_timezone;
    -- Unknown provider usage does not block new requests. It stays unknown (NULL,
    -- never zero or estimated) in assistant_billing_unreconciled_usage until the
    -- deferred server-side reconciliation fills it. Meanwhile the request still
    -- counts once toward the rate window and monthly request cap (below), and its
    -- unknown audio/tokens add nothing to the caps (sum ignores NULL).
    SELECT count(*) INTO rate_count FROM assistant_billing_reservations WHERE operation_id = p_operation
      AND kind = 'request' AND created_at > now() - make_interval(secs => policy.rate_window_seconds);
    SELECT coalesce(sum(greatest(CASE WHEN r.kind = 'request' THEN 1 ELSE 0 END, coalesce(u.request_count, 0))),0) INTO used_requests
      FROM assistant_billing_reservations r LEFT JOIN assistant_billing_usage u ON u.operation_id = r.operation_id AND u.lease = r.lease
      WHERE r.operation_id = p_operation AND r.created_at >= monthly_start;
    SELECT coalesce(sum(audio_minutes),0) INTO used_audio FROM assistant_billing_usage WHERE operation_id = p_operation AND created_at >= monthly_start;
    IF rate_count >= policy.rate_requests OR used_requests >= policy.monthly_requests OR used_audio >= policy.monthly_audio_minutes
    THEN RAISE EXCEPTION 'billing-cap-reached'; END IF;
  END IF;
  RETURN QUERY INSERT INTO assistant_billing_reservations (operation_id,purpose,request_ref,kind,routing)
    VALUES (p_operation,p_purpose,p_request,p_kind,'shared') RETURNING *;
END;
$$;
REVOKE ALL ON FUNCTION public.assistant_billing_reserve(uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assistant_billing_reserve(uuid,text,text,text) TO service_role;

UPDATE public.operations SET schema_version = 64 WHERE schema_version = 65;

COMMIT;
