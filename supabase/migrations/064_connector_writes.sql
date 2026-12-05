-- WRITTEN ONLY / NOT APPLIED. Apply gate: Design PASS, a Tim card and one verified backup
-- (t1928u covered only 060 and batch 4). Never run this from a build session; prod v2 is
-- SELECT-only for GTHO Build.
-- Held release (050 / 060 / 061 pattern): HELD_SCHEMA_VERSIONS = [64], the compiled ceiling stays 62.
-- Rollback SQL is tests/sql/064-connector-writes-rollback.sql; it is not a migration file.
-- Migration 064 (#437 PR C1): write-tool support, access levels and the member link.
-- Brief: session_briefs/BOT_CONNECTOR_PR_C_2026-12-04.md §6.
-- Objects (exactly these; no new table). The 060 connector_gate count is unchanged.
--   1. connector_confirm_tokens.payload jsonb (size-capped; no SELECT policy).
--   2. connector_issue_confirm_token replaced (8-argument; stores payload; refuses look-only).
--   3. connector_consume_confirm_token replaced (no payload_hash argument; returns payload;
--      stamps connector_calls.preview_call_id on the commit call).
--   4. connector_restore_in_progress().
--   5. connector_apply_rows() SECURITY INVOKER, atomic write + log, no delete.
--   6. connector_log_writes replaced (derives workflow_key when NULL).
--   7. connector_connections.access_level text NOT NULL DEFAULT 'look_only'.
--   8. connector_connections.member_user_id; revoke_reason and audit action CHECKs widened;
--      connector_member_follow replaced (assignee_left).
--   9. connector_can_save().
--  10. connector_begin_call replaced (061 body plus access_level in connection).
--  11. CONNECTOR LOOK-ONLY restrictive policy trio on every public base table.
--  12. No database function changes access_level (service-role edge function only).
--  13. Stamp 64.
-- Do not amend 060 or 061. 063 is reserved for #612 Part 2 and is not this file.
BEGIN;

-- 1. Token payload (G1). Still no SELECT policy for anyone; only the RPCs below touch it.
ALTER TABLE public.connector_confirm_tokens
  ADD COLUMN IF NOT EXISTS payload jsonb;
ALTER TABLE public.connector_confirm_tokens
  DROP CONSTRAINT IF EXISTS connector_confirm_tokens_payload_check;
ALTER TABLE public.connector_confirm_tokens
  ADD CONSTRAINT connector_confirm_tokens_payload_check
  CHECK (payload IS NULL OR octet_length(payload::text) <= 262144);
COMMENT ON COLUMN public.connector_confirm_tokens.payload IS
  '#437 PR C / 064: exact resolved preview payload bound to the token. No SELECT policy.';

-- 7. Access level (C4 B, C5 A). Default look_only so a path that forgets to set it fails safe.
ALTER TABLE public.connector_connections
  ADD COLUMN IF NOT EXISTS access_level text NOT NULL DEFAULT 'look_only';
ALTER TABLE public.connector_connections
  DROP CONSTRAINT IF EXISTS connector_connections_access_level_check;
ALTER TABLE public.connector_connections
  ADD CONSTRAINT connector_connections_access_level_check
  CHECK (access_level IN ('look_only','can_save'));
COMMENT ON COLUMN public.connector_connections.access_level IS
  '#437 PR C / 064: look_only or can_save. Default look_only (C5 A). Owner/admin change it via gtho-connector-connections only.';

-- 8. Member link (C6 A). Nullable so a PR D onboarding connection is not blocked. No FK.
ALTER TABLE public.connector_connections
  ADD COLUMN IF NOT EXISTS member_user_id uuid;
CREATE INDEX IF NOT EXISTS connector_connections_member_user_id_idx
  ON public.connector_connections (member_user_id);
COMMENT ON COLUMN public.connector_connections.member_user_id IS
  '#437 PR C / 064: the team member this Farm Assistant is for (C6 A). Required at provision for kind farm_assistant.';

-- 8. Widen the 060 CHECKs by their auto-generated names (confirmed against the 060 fixture).
ALTER TABLE public.connector_connections
  DROP CONSTRAINT IF EXISTS connector_connections_revoke_reason_check;
ALTER TABLE public.connector_connections
  ADD CONSTRAINT connector_connections_revoke_reason_check
  CHECK (revoke_reason IN (
    'disconnect','owner_left','member_removed','onboarding_ended','onboarding_expired','assignee_left'));

ALTER TABLE public.connector_audit_events
  DROP CONSTRAINT IF EXISTS connector_audit_events_action_check;
ALTER TABLE public.connector_audit_events
  ADD CONSTRAINT connector_audit_events_action_check
  CHECK (action IN (
    'provision','reuse','approve','approve_failed','refused','disconnect','auth_revoked',
    'owner_left','member_removed','onboarding_start','onboarding_end','onboarding_expired',
    'access_changed','assignee_left'));

-- 9. True when the caller has an active connection on its pinned farm with can_save. Never raises.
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

-- 4. Q-B restore fence probe. Runs connector_caller (refuses a non-assistant, closed gate,
--    revoked connection). Returns whether a fence row exists for the connection's operation.
--    Does not take the fence's advisory lock.
CREATE OR REPLACE FUNCTION public.connector_restore_in_progress()
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn public.connector_connections;
BEGIN
  v_conn := public.connector_caller();
  RETURN EXISTS (
    SELECT 1 FROM public.assistant_restore_fences f
    WHERE f.operation_id = v_conn.operation_id);
END;
$$;
REVOKE ALL ON FUNCTION public.connector_restore_in_progress() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_restore_in_progress() TO authenticated;

-- 2. Issue a confirm token, now storing the resolved payload. DROP the 060 7-argument
--    signature first (safe: no bot, and so no token, can exist on prod before #563).
DROP FUNCTION IF EXISTS public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text);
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

-- 3. Consume a confirm token. The model never sends a payload; the stored payload is returned.
--    Same status table as 060 §7.2 minus mismatch. On ok, links the commit call to the preview (G3).
DROP FUNCTION IF EXISTS public.connector_consume_confirm_token(uuid, text, text, text);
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

-- 6. Log before/after rows (060 body plus workflow_key derivation when NULL; G2).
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
--    Table and column names go through format('%I') only after to_regclass / catalog checks.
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

-- 10. begin_call: 061 body unchanged, plus access_level inside the connection object.
CREATE OR REPLACE FUNCTION public.connector_begin_call(
  p_tool text, p_tool_version text, p_connector_version text, p_intent text,
  p_intent_redacted text, p_args jsonb, p_preview_call_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn    public.connector_connections;
  v_session public.onboarding_sessions;
  v_refusal text;
  v_call_id uuid;
  v_op_name text;
  v_stamp   integer;
  v_farms   jsonb;
  v_members jsonb;
BEGIN
  v_conn := public.connector_caller();

  IF p_preview_call_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.connector_calls c WHERE c.id = p_preview_call_id AND c.connection_id = v_conn.id) THEN
    RAISE EXCEPTION 'connector_begin_call: preview call is not this assistant''s' USING ERRCODE = '42501';
  END IF;

  IF (SELECT count(*) FROM public.connector_calls c
      WHERE c.connection_id = v_conn.id AND c.created_at > now() - interval '60 seconds') >= 60 THEN
    v_refusal := 'rate_limited_minute';
  ELSIF (SELECT count(*) FROM public.connector_calls c
         WHERE c.connection_id = v_conn.id AND c.created_at > now() - interval '24 hours') >= 5000 THEN
    v_refusal := 'rate_limited_day';
  END IF;

  IF v_conn.kind = 'onboarding' THEN
    SELECT s.* INTO v_session FROM public.onboarding_sessions s WHERE s.connection_id = v_conn.id;
  END IF;

  SELECT o.name, o.schema_version INTO v_op_name, v_stamp FROM public.operations o WHERE o.id = v_conn.operation_id;

  INSERT INTO public.connector_calls (
    operation_id, connection_id, actor_user_id, client, oauth_client_id, onboarding_session_id,
    tool, tool_version, connector_version, schema_version, intent, intent_redacted, args,
    status, error_code, preview_call_id, finished_at)
  VALUES (
    v_conn.operation_id, v_conn.id, auth.uid(), v_conn.client, v_conn.oauth_client_id, v_session.id,
    p_tool, p_tool_version, p_connector_version, v_stamp, p_intent, p_intent_redacted, COALESCE(p_args, '{}'::jsonb),
    CASE WHEN v_refusal IS NULL THEN 'started' ELSE 'refused' END, v_refusal, p_preview_call_id,
    CASE WHEN v_refusal IS NULL THEN NULL ELSE now() END)
  RETURNING id INTO v_call_id;

  UPDATE public.connector_connections c SET last_used_at = now()
  WHERE c.id = v_conn.id AND (c.last_used_at IS NULL OR c.last_used_at < now() - interval '60 seconds');

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name) ORDER BY f.name, f.id), '[]'::jsonb)
    INTO v_farms FROM public.farms f WHERE f.operation_id = v_conn.operation_id;

  -- §14 Q-T3 B (t1966s7823): accepted non-bot members, names/ids/roles only, and only when the
  -- owner switch is on. The switch is on when the operation has farm_settings rows and every one
  -- of them has connector_share_member_names = true (fail closed). No email, no phone.
  IF EXISTS (SELECT 1 FROM public.farm_settings s WHERE s.operation_id = v_conn.operation_id)
     AND NOT EXISTS (SELECT 1 FROM public.farm_settings s
                     WHERE s.operation_id = v_conn.operation_id AND s.connector_share_member_names IS NOT TRUE) THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'display_name', m.display_name, 'role', m.role)
                              ORDER BY m.display_name, m.user_id), '[]'::jsonb)
      INTO v_members
      FROM public.operation_members m
     WHERE m.operation_id = v_conn.operation_id
       AND m.user_id IS NOT NULL AND m.accepted_at IS NOT NULL AND m.role <> 'bot';
  END IF;

  RETURN jsonb_build_object(
    'call_id', v_call_id,
    'allowed', v_refusal IS NULL,
    'refusal', v_refusal,
    'farm', jsonb_build_object('operation_id', v_conn.operation_id, 'operation_name', v_op_name, 'farms', v_farms),
    'connection', jsonb_build_object('id', v_conn.id, 'kind', v_conn.kind, 'label', v_conn.label,
                                     'client', v_conn.client, 'created_at', v_conn.created_at,
                                     'access_level', v_conn.access_level),
    'onboarding_session', CASE WHEN v_session.id IS NULL THEN NULL
                               ELSE jsonb_build_object('id', v_session.id, 'expires_at', v_session.expires_at) END,
    'schema_version', v_stamp)
    || CASE WHEN v_members IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('members', v_members) END;
END;
$$;

-- 8. member follow: 060 body unchanged plus assignee_left when a linked non-bot member leaves.
CREATE OR REPLACE FUNCTION public.connector_member_follow()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  c record;
BEGIN
  IF TG_OP = 'DELETE' AND OLD.role = 'bot' AND OLD.user_id IS NOT NULL THEN
    FOR c IN
      UPDATE public.connector_connections
      SET revoked_at = now(), revoke_reason = 'member_removed', revoked_by = auth.uid(), updated_at = now()
      WHERE bot_user_id = OLD.user_id AND revoked_at IS NULL
      RETURNING id, operation_id, client, oauth_client_id
    LOOP
      INSERT INTO public.connector_audit_events (operation_id, connection_id, actor_user_id, action, client, oauth_client_id)
      VALUES (c.operation_id, c.id, auth.uid(), 'member_removed', c.client, c.oauth_client_id);
    END LOOP;
  END IF;

  IF OLD.role = 'owner' AND OLD.user_id IS NOT NULL AND (
       TG_OP = 'DELETE'
       OR NEW.role <> 'owner'
       OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.accepted_at IS NULL) THEN
    FOR c IN
      UPDATE public.connector_connections
      SET revoked_at = now(), revoke_reason = 'owner_left', updated_at = now()
      WHERE operation_id = OLD.operation_id AND created_by = OLD.user_id AND revoked_at IS NULL
      RETURNING id, operation_id, bot_user_id, client, oauth_client_id
    LOOP
      -- Re-entry on this delete is a no-op: the connection is already revoked.
      DELETE FROM public.operation_members
      WHERE operation_id = OLD.operation_id AND user_id = c.bot_user_id AND role = 'bot';
      INSERT INTO public.connector_audit_events (operation_id, connection_id, actor_user_id, action, client, oauth_client_id)
      VALUES (c.operation_id, c.id, auth.uid(), 'owner_left', c.client, c.oauth_client_id);
    END LOOP;
  END IF;

  -- Q-C6 A: a linked member leaving (deleted, loses accepted state, or changes user) ends that
  -- connection with assignee_left. Runs after the 060 branches so owner_left takes precedence
  -- when the same person is both the connecting owner and the linked member.
  IF OLD.role <> 'bot' AND OLD.user_id IS NOT NULL AND (
       TG_OP = 'DELETE'
       OR NEW.accepted_at IS NULL
       OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    FOR c IN
      UPDATE public.connector_connections
      SET revoked_at = now(), revoke_reason = 'assignee_left', revoked_by = auth.uid(), updated_at = now()
      WHERE operation_id = OLD.operation_id
        AND member_user_id = OLD.user_id
        AND revoked_at IS NULL
      RETURNING id, operation_id, bot_user_id, client, oauth_client_id
    LOOP
      DELETE FROM public.operation_members
      WHERE operation_id = OLD.operation_id AND user_id = c.bot_user_id AND role = 'bot';
      INSERT INTO public.connector_audit_events (operation_id, connection_id, actor_user_id, action, client, oauth_client_id)
      VALUES (c.operation_id, c.id, auth.uid(), 'assignee_left', c.client, c.oauth_client_id);
    END LOOP;
  END IF;

  RETURN NULL;
END;
$$;

-- 11. CONNECTOR LOOK-ONLY block: restrictive INSERT / UPDATE / DELETE policies on every
--     public base table. People are unaffected (is_bot() is false); reads are untouched.
--     A later migration that adds a public table (for example 063) must add the trio; the
--     catalog test fails if any public base table lacks one.
-- >>> CONNECTOR LOOK-ONLY >>>
DO $look$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename LOOP
    EXECUTE format('DROP POLICY IF EXISTS connector_look_only_insert ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY connector_look_only_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated '
      'WITH CHECK ((NOT (SELECT public.is_bot()) OR (SELECT public.connector_can_save())))', t);
    EXECUTE format('DROP POLICY IF EXISTS connector_look_only_update ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY connector_look_only_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated '
      'USING ((NOT (SELECT public.is_bot()) OR (SELECT public.connector_can_save()))) '
      'WITH CHECK ((NOT (SELECT public.is_bot()) OR (SELECT public.connector_can_save())))', t);
    EXECUTE format('DROP POLICY IF EXISTS connector_look_only_delete ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY connector_look_only_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated '
      'USING ((NOT (SELECT public.is_bot()) OR (SELECT public.connector_can_save())))', t);
  END LOOP;
END
$look$;
-- <<< END CONNECTOR LOOK-ONLY <<<

-- 12. There is no database function that changes access_level. Only the service-role
--     gtho-connector-connections function writes it; authenticated has no UPDATE on
--     connector_connections (060 §6.1).

-- 13. Stamp.
UPDATE public.operations SET schema_version = 64 WHERE schema_version < 64;

COMMIT;
