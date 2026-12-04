-- Down script for migration 061 (#437 PR B, §14 Q-T3). Not a migration file; never applied by the
-- client or the ledger. Run as postgres, one transaction, only if a post-apply check fails.
-- Restores the 060 catalog: connector_begin_call back to its 060 body (CREATE OR REPLACE keeps the
-- grants), drops the guard trigger and function, drops the column (the switch values are lost; they
-- are all false until an owner turns one on), recreates connector_connections_farm_assistant_unique
-- exactly as 060 defines it (refuses first if any farm has more than one active Farm Assistant),
-- stamp back to 60.
BEGIN;

-- Tim t1979s7875: 061 dropped this unique index so a farm can have more than one active Farm
-- Assistant. Refuse the rollback rather than leave a unique index that existing rows would violate.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.connector_connections
    WHERE kind = 'farm_assistant' AND revoked_at IS NULL
    GROUP BY operation_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION '061 rollback: cannot restore connector_connections_farm_assistant_unique while a farm has more than one active Farm Assistant';
  END IF;
END $$;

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

  -- §14 Q-T3 default A: no members list in this reply.
  RETURN jsonb_build_object(
    'call_id', v_call_id,
    'allowed', v_refusal IS NULL,
    'refusal', v_refusal,
    'farm', jsonb_build_object('operation_id', v_conn.operation_id, 'operation_name', v_op_name, 'farms', v_farms),
    'connection', jsonb_build_object('id', v_conn.id, 'kind', v_conn.kind, 'label', v_conn.label,
                                     'client', v_conn.client, 'created_at', v_conn.created_at),
    'onboarding_session', CASE WHEN v_session.id IS NULL THEN NULL
                               ELSE jsonb_build_object('id', v_session.id, 'expires_at', v_session.expires_at) END,
    'schema_version', v_stamp);
END;
$$;

DROP TRIGGER IF EXISTS farm_settings_connector_share_guard ON public.farm_settings;
DROP FUNCTION IF EXISTS public.guard_farm_settings_connector_share();
ALTER TABLE public.farm_settings DROP COLUMN IF EXISTS connector_share_member_names;

-- Recreate the 060 unique index (exact 060 definition) now that the check above has passed.
CREATE UNIQUE INDEX IF NOT EXISTS connector_connections_farm_assistant_unique
  ON public.connector_connections (operation_id) WHERE kind = 'farm_assistant' AND revoked_at IS NULL;

UPDATE public.operations SET schema_version = 60;

COMMIT;
