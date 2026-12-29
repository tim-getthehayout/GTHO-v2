-- Rolls back 080 (assistant gap reports copied into farm Feedback).
-- Restores the 060 body of connector_log_gap, drops the private helper, and
-- returns operations at stamp 80 to 79. Existing Feedback copies stay.
-- Applying this to prod is a go-live action and needs a Tim card.
BEGIN;

CREATE OR REPLACE FUNCTION public.connector_log_gap(p_call_id uuid, p_asked text, p_asked_redacted text, p_reason text)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn public.connector_connections;
  v_call public.connector_calls;
  v_id   uuid;
BEGIN
  v_conn := public.connector_caller();
  SELECT c.* INTO v_call FROM public.connector_calls c
  WHERE c.id = p_call_id AND c.connection_id = v_conn.id AND c.actor_user_id = auth.uid();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'connector_log_gap: call is not this assistant''s' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.connector_gaps (call_id, operation_id, connection_id, asked, asked_redacted, reason)
  VALUES (v_call.id, v_call.operation_id, v_call.connection_id, p_asked, p_asked_redacted, p_reason)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.connector_log_gap(uuid, text, text, text) IS NULL;

DROP FUNCTION IF EXISTS connector_private.connector_gap_to_feedback(uuid, uuid, text, text, timestamptz);

UPDATE public.operations SET schema_version = 79 WHERE schema_version = 80;

COMMIT;
