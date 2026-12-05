-- Down script for migration 064 (#437 PR C1). Not a migration file; never applied by the
-- client or the ledger. Run as postgres, one transaction, only if a post-apply check fails.
-- Restores the pre-064 catalog: 061 connector_begin_call, 060 issue / consume / log_writes /
-- member_follow bodies and signatures, drops the look-only policies and the new functions
-- and columns, restores the 060 CHECK lists, stamp back to 63 when 063 is present
-- (animal_lactation_periods) otherwise 62.
-- Refuses while an unexpired unconsumed confirm token exists.
-- Brief: session_briefs/BOT_CONNECTOR_PR_C_2026-12-04.md §6 / §8 T16.
BEGIN;

-- Refuse rather than drop a preview the farmer has not committed or let expire.
DO $refuse$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.connector_confirm_tokens
    WHERE consumed_at IS NULL AND expires_at > now()
  ) THEN
    RAISE EXCEPTION '064 rollback: an unexpired unconsumed confirm token exists';
  END IF;
END
$refuse$;

-- >>> CONNECTOR LOOK-ONLY >>>
DO $look$
DECLARE
  t text;
BEGIN
  FOR t IN
    SELECT DISTINCT tablename FROM pg_policies
    WHERE schemaname = 'public'
      AND policyname IN ('connector_look_only_insert','connector_look_only_update','connector_look_only_delete')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS connector_look_only_insert ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS connector_look_only_update ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS connector_look_only_delete ON public.%I', t);
  END LOOP;
END
$look$;
-- <<< END CONNECTOR LOOK-ONLY <<<

DROP FUNCTION IF EXISTS public.connector_apply_rows(uuid, text, text, jsonb);
DROP FUNCTION IF EXISTS public.connector_restore_in_progress();
DROP FUNCTION IF EXISTS public.connector_can_save();

-- Restore 060 7-argument issue; drop the 8-argument 064 signature.
DROP FUNCTION IF EXISTS public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text, jsonb);
CREATE OR REPLACE FUNCTION public.connector_issue_confirm_token(
  p_preview_call_id uuid, p_tool text, p_target_table text, p_payload_hash text,
  p_read_versions jsonb, p_row_count integer, p_label text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn    public.connector_connections;
  v_token   text;
  v_id      uuid;
  v_expires timestamptz;
BEGIN
  v_conn := public.connector_caller();
  IF NOT EXISTS (
    SELECT 1 FROM public.connector_calls c
    WHERE c.id = p_preview_call_id AND c.connection_id = v_conn.id
      AND c.actor_user_id = auth.uid() AND c.status = 'started') THEN
    RAISE EXCEPTION 'connector_issue_confirm_token: preview call is not open for this assistant' USING ERRCODE = '42501';
  END IF;
  v_token := 'gtc_' || rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  INSERT INTO public.connector_confirm_tokens (
    operation_id, connection_id, actor_user_id, preview_call_id, tool, target_table, payload_hash,
    token_hash, token_hint, label, row_count, read_versions, expires_at)
  VALUES (
    v_conn.operation_id, v_conn.id, auth.uid(), p_preview_call_id, p_tool, p_target_table, p_payload_hash,
    encode(extensions.digest(v_token, 'sha256'), 'hex'), substr(v_token, 5, 8), p_label, p_row_count,
    COALESCE(p_read_versions, '{}'::jsonb), now() + interval '10 minutes')
  RETURNING id, expires_at INTO v_id, v_expires;
  RETURN jsonb_build_object('token', v_token, 'token_id', v_id, 'token_hint', substr(v_token, 5, 8), 'expires_at', v_expires);
END;
$$;


REVOKE ALL ON FUNCTION public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text) TO authenticated;

-- Restore 060 4-argument consume; drop the 3-argument 064 signature.
DROP FUNCTION IF EXISTS public.connector_consume_confirm_token(uuid, text, text);
CREATE OR REPLACE FUNCTION public.connector_consume_confirm_token(
  p_commit_call_id uuid, p_token text, p_payload_hash text, p_idempotency_key text)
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
    RETURN jsonb_build_object('status', 'not_found', 'token_id', NULL, 'read_versions', NULL, 'commit_result', NULL);
  END IF;
  IF v_tok.consumed_at IS NULL AND now() >= v_tok.expires_at THEN
    RETURN jsonb_build_object('status', 'expired', 'token_id', v_tok.id, 'read_versions', NULL, 'commit_result', NULL);
  END IF;
  IF p_payload_hash IS DISTINCT FROM v_tok.payload_hash THEN
    RETURN jsonb_build_object('status', 'mismatch', 'token_id', v_tok.id, 'read_versions', NULL, 'commit_result', NULL);
  END IF;

  IF v_tok.consumed_at IS NULL THEN
    UPDATE public.connector_confirm_tokens t
    SET consumed_at = now(), idempotency_key = p_idempotency_key, commit_call_id = p_commit_call_id, commit_status = 'pending'
    WHERE t.id = v_tok.id;
    RETURN jsonb_build_object('status', 'ok', 'token_id', v_tok.id, 'read_versions', v_tok.read_versions, 'commit_result', NULL);
  END IF;

  IF p_idempotency_key IS NOT DISTINCT FROM v_tok.idempotency_key THEN
    IF v_tok.commit_status = 'committed' THEN
      RETURN jsonb_build_object('status', 'replay', 'token_id', v_tok.id, 'read_versions', v_tok.read_versions, 'commit_result', v_tok.commit_result);
    END IF;
    IF v_tok.commit_status = 'failed'
       OR (v_tok.commit_status = 'pending' AND v_tok.consumed_at < now() - interval '60 seconds') THEN
      UPDATE public.connector_confirm_tokens t
      SET commit_call_id = p_commit_call_id, commit_status = 'pending'
      WHERE t.id = v_tok.id;
      RETURN jsonb_build_object('status', 'ok', 'token_id', v_tok.id, 'read_versions', v_tok.read_versions, 'commit_result', NULL);
    END IF;
  END IF;

  RETURN jsonb_build_object('status', 'used', 'token_id', v_tok.id, 'read_versions', NULL, 'commit_result', NULL);
END;
$$;


REVOKE ALL ON FUNCTION public.connector_consume_confirm_token(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_consume_confirm_token(uuid, text, text, text) TO authenticated;

-- Restore 060 log_writes (CREATE OR REPLACE keeps the 060 grants).
CREATE OR REPLACE FUNCTION public.connector_log_writes(p_call_id uuid, p_rows jsonb)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn  public.connector_connections;
  v_call  public.connector_calls;
  v_count integer;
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
  RETURN v_count;
END;
$$;

-- §7.3 Record a gap on one of the caller's calls.


-- Restore 061 begin_call (CREATE OR REPLACE keeps the grants).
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
                                     'client', v_conn.client, 'created_at', v_conn.created_at),
    'onboarding_session', CASE WHEN v_session.id IS NULL THEN NULL
                               ELSE jsonb_build_object('id', v_session.id, 'expires_at', v_session.expires_at) END,
    'schema_version', v_stamp)
    || CASE WHEN v_members IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('members', v_members) END;
END;
$$;


-- Restore 060 member_follow (CREATE OR REPLACE; trigger already points at this name).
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

  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS operation_members_connector_follow ON public.operation_members;
CREATE TRIGGER operation_members_connector_follow
  AFTER DELETE OR UPDATE OF role, user_id, accepted_at ON public.operation_members
  FOR EACH ROW EXECUTE FUNCTION public.connector_member_follow();



-- Columns and CHECKs.
ALTER TABLE public.connector_confirm_tokens
  DROP CONSTRAINT IF EXISTS connector_confirm_tokens_payload_check;
ALTER TABLE public.connector_confirm_tokens
  DROP COLUMN IF EXISTS payload;

ALTER TABLE public.connector_connections
  DROP CONSTRAINT IF EXISTS connector_connections_access_level_check;
ALTER TABLE public.connector_connections
  DROP COLUMN IF EXISTS access_level;
DROP INDEX IF EXISTS public.connector_connections_member_user_id_idx;
ALTER TABLE public.connector_connections
  DROP COLUMN IF EXISTS member_user_id;

ALTER TABLE public.connector_connections
  DROP CONSTRAINT IF EXISTS connector_connections_revoke_reason_check;
ALTER TABLE public.connector_connections
  ADD CONSTRAINT connector_connections_revoke_reason_check
  CHECK (revoke_reason IN (
    'disconnect','owner_left','member_removed','onboarding_ended','onboarding_expired'));

ALTER TABLE public.connector_audit_events
  DROP CONSTRAINT IF EXISTS connector_audit_events_action_check;
ALTER TABLE public.connector_audit_events
  ADD CONSTRAINT connector_audit_events_action_check
  CHECK (action IN (
    'provision','reuse','approve','approve_failed','refused','disconnect','auth_revoked',
    'owner_left','member_removed','onboarding_start','onboarding_end','onboarding_expired'));

-- Stamp back to the pre-064 ceiling: 63 when 063's table is present, otherwise 62.
UPDATE public.operations
SET schema_version = CASE
  WHEN to_regclass('public.animal_lactation_periods') IS NOT NULL THEN 63
  ELSE 62
END
WHERE schema_version = 64;

COMMIT;
