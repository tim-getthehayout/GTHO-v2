-- WRITTEN ONLY / NOT APPLIED. Apply gate: Design PASS, a Tim card and one verified backup
-- (t1928u covered only 060 and batch 4). Never run this from a build session; prod v2 is
-- SELECT-only for GTHO Build.
-- Held release (050 / 057 pattern): HELD_SCHEMA_VERSIONS = [61], the compiled ceiling stays 60.
-- Rollback SQL is tests/sql/061-connector-share-member-names-rollback.sql; it is not a migration file.
-- Migration 061 (#437 PR B, §14 Q-T3 B, Tim card t1966s7823): the per-farm owner switch that lets a
-- connected assistant see member names and ids, off by default.
--   1. farm_settings.connector_share_member_names boolean NOT NULL DEFAULT false. No backfill: the
--      default is the value, so every existing farm stays off.
--   2. Only an owner or admin (never a bot) may change it. A team member's sync push of an unchanged
--      row still passes; a team member's change keeps the stored value; a bot's change is refused.
--   3. connector_begin_call (060 body unchanged otherwise) adds members [{user_id, display_name,
--      role}] for accepted non-bot members, only when the switch is on. No new operation_members
--      policy for the bot (Q2 A); emails and phones stay hidden.
--   4. DROP INDEX IF EXISTS public.connector_connections_farm_assistant_unique, so a farm can have
--      more than one active Farm Assistant (Tim t1979s7875). Labels stay unique per farm (060
--      connector_connections_label_unique is unchanged). Do not amend 060.
-- No table is added, so the connector_gate policy count stays 93 of 93; nothing here touches the
-- connector gate (no CONNECTOR GATE block is needed).
-- Locked scope: session_briefs/BOT_CONNECTOR_PR_B_2026-12-04.md §6 (Tim t1979s7875: owner/admin switch
-- on Connected assistants and Farm Settings) and BOT_CONNECTOR_060_2026-12-03.md §14.
BEGIN;

-- 1. The switch.
ALTER TABLE public.farm_settings
  ADD COLUMN IF NOT EXISTS connector_share_member_names boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.farm_settings.connector_share_member_names IS
  '#437 PR B / §14 Q-T3: let a connected assistant see member names and ids (no email, no phone). Default false. Owner/admin only.';

-- 2. Owner/admin only. Plain plpgsql (not SECURITY DEFINER); the 056 helpers it calls are definer.
CREATE OR REPLACE FUNCTION public.guard_farm_settings_connector_share()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- service_role, postgres and the table owner (migrations, restores) are not limited here.
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.connector_share_member_names IS NOT DISTINCT FROM OLD.connector_share_member_names THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.connector_share_member_names IS NOT TRUE THEN
    RETURN NEW;
  END IF;
  IF public.is_bot() THEN
    RAISE EXCEPTION 'farm_settings: a connected assistant cannot change connector_share_member_names'
      USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_operation_admin(NEW.operation_id) THEN
    -- A team member's push keeps the stored value (sync safety); a new row stays off.
    IF TG_OP = 'UPDATE' THEN
      NEW.connector_share_member_names := OLD.connector_share_member_names;
    ELSE
      NEW.connector_share_member_names := false;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS farm_settings_connector_share_guard ON public.farm_settings;
CREATE TRIGGER farm_settings_connector_share_guard
  BEFORE INSERT OR UPDATE OF connector_share_member_names ON public.farm_settings
  FOR EACH ROW EXECUTE FUNCTION public.guard_farm_settings_connector_share();
REVOKE ALL ON FUNCTION public.guard_farm_settings_connector_share() FROM PUBLIC, anon, authenticated;

-- 4. Tim t1979s7875: more than one active Farm Assistant per farm.
DROP INDEX IF EXISTS public.connector_connections_farm_assistant_unique;

-- 3. §7.1 begin_call with the Q-T3 members list. CREATE OR REPLACE keeps the 060 grants
--    (REVOKE FROM PUBLIC, anon; GRANT EXECUTE TO authenticated).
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

UPDATE public.operations SET schema_version = 61 WHERE schema_version < 61;

COMMIT;
