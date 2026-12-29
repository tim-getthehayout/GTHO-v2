-- Migration 080: copy assistant gap reports into that farm's Feedback list.
-- Brief: session_briefs/MCP_GAPS_TO_TEAM_2026-12-29.md.
-- FILE ONLY until Tim's apply card with a verified pre-080 backup.
-- Replaces connector_log_gap and adds connector_private.connector_gap_to_feedback.
-- No new table, column, foreign key, index, or policy. connector_gaps is unchanged.
-- Held: HELD_SCHEMA_VERSIONS = [80], RELEASED_SCHEMA_VERSION = 79.

BEGIN;

LOCK TABLE public.connector_gaps IN SHARE ROW EXCLUSIVE MODE;

CREATE OR REPLACE FUNCTION connector_private.connector_gap_to_feedback(
  p_operation_id uuid,
  p_submitter_id uuid,
  p_asked text,
  p_reason text,
  p_at timestamptz
) RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_asked  text;
  v_reason text;
  v_norm   text;
  v_title  text;
  v_note   text;
  v_match  public.submissions;
  v_ts     text;
  v_entry  jsonb;
  v_thread jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('connector_gap_feedback:' || p_operation_id::text, 0));

  v_asked := regexp_replace(regexp_replace(COALESCE(p_asked, ''), '^[[:space:]]+', ''), '[[:space:]]+$', '');
  v_reason := regexp_replace(regexp_replace(COALESCE(p_reason, ''), '^[[:space:]]+', ''), '[[:space:]]+$', '');
  v_norm := lower(btrim(regexp_replace(v_asked, '[[:space:]]+', ' ', 'g'), ' '));
  IF char_length(v_asked) <= 80 THEN
    v_title := v_asked;
  ELSE
    v_title := left(v_asked, 77) || '...';
  END IF;
  v_note := v_asked || chr(10) || chr(10) || 'Reason: ' || v_reason;

  SELECT s.* INTO v_match
  FROM public.submissions s
  WHERE s.operation_id = p_operation_id
    AND s.type = 'feedback'
    AND s.area = 'Assistant couldn''t do'
    AND s.status NOT IN ('closed', 'done')
    AND lower(btrim(regexp_replace(COALESCE(s.first_note, ''), '[[:space:]]+', ' ', 'g'), ' ')) = v_norm
  ORDER BY s.created_at DESC, s.id DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    v_ts := to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
    v_entry := jsonb_build_object(
      'role', 'assistant',
      'text', 'Asked again at ' || v_ts || '. Reason: ' || v_reason,
      'ts', v_ts,
      'author', p_submitter_id
    );
    IF v_match.thread IS NULL OR jsonb_typeof(v_match.thread) = 'null' THEN
      v_thread := '[]'::jsonb;
    ELSIF jsonb_typeof(v_match.thread) <> 'array' THEN
      RAISE EXCEPTION 'connector_gap_to_feedback: thread is not an array' USING ERRCODE = '22023';
    ELSE
      v_thread := v_match.thread;
    END IF;
    UPDATE public.submissions
    SET thread = v_thread || jsonb_build_array(v_entry),
        updated_at = p_at
    WHERE id = v_match.id;
  ELSE
    INSERT INTO public.submissions (
      id, operation_id, submitter_id, app, type, area, title, note, first_note,
      status, priority, thread, filed_at, created_at, updated_at
    ) VALUES (
      gen_random_uuid(), p_operation_id, p_submitter_id, 'gthy', 'feedback',
      'Assistant couldn''t do', v_title, v_note, v_asked,
      'open', 'normal', '[]'::jsonb, p_at, p_at, p_at
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION connector_private.connector_gap_to_feedback(uuid, uuid, text, text, timestamptz) FROM PUBLIC, anon, authenticated;

DO $backfill$
DECLARE
  v_comment text;
  rec record;
BEGIN
  SELECT obj_description('public.connector_log_gap(uuid,text,text,text)'::regprocedure) INTO v_comment;
  IF v_comment IS NOT DISTINCT FROM '080: copies gaps to Feedback' THEN
    RETURN;
  END IF;
  FOR rec IN
    SELECT g.operation_id,
           COALESCE(c.actor_user_id, conn.bot_user_id) AS submitter_id,
           g.asked,
           g.reason,
           g.created_at
    FROM public.connector_gaps g
    LEFT JOIN public.connector_calls c ON c.id = g.call_id
    LEFT JOIN public.connector_connections conn ON conn.id = g.connection_id
    ORDER BY g.created_at, g.id
  LOOP
    PERFORM connector_private.connector_gap_to_feedback(
      rec.operation_id, rec.submitter_id, rec.asked, rec.reason, rec.created_at);
  END LOOP;
END
$backfill$;

CREATE OR REPLACE FUNCTION public.connector_log_gap(p_call_id uuid, p_asked text, p_asked_redacted text, p_reason text)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn public.connector_connections;
  v_call public.connector_calls;
  v_id   uuid;
  v_at   timestamptz;
BEGIN
  v_conn := public.connector_caller();
  SELECT c.* INTO v_call FROM public.connector_calls c
  WHERE c.id = p_call_id AND c.connection_id = v_conn.id AND c.actor_user_id = auth.uid();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'connector_log_gap: call is not this assistant''s' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.connector_gaps (call_id, operation_id, connection_id, asked, asked_redacted, reason)
  VALUES (v_call.id, v_call.operation_id, v_call.connection_id, p_asked, p_asked_redacted, p_reason)
  RETURNING id, created_at INTO v_id, v_at;
  PERFORM connector_private.connector_gap_to_feedback(
    v_call.operation_id, v_call.actor_user_id, p_asked, p_reason, v_at);
  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.connector_log_gap(uuid, text, text, text) IS '080: copies gaps to Feedback';

REVOKE ALL ON FUNCTION public.connector_log_gap(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_log_gap(uuid, text, text, text) TO authenticated;

UPDATE public.operations SET schema_version = 80 WHERE schema_version < 80;

COMMIT;
