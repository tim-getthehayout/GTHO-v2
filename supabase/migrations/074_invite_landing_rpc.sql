-- Migration 074: invite landing preview, and case-insensitive claim_pending_invite.
-- Brief: session_briefs/ISSUE_630_INVITE_LANDING_OPTION_B_2026-12-23.md.
-- FILE ONLY until Tim's apply card with a verified backup.
-- Two functions only. No new table, column, index, or policy.
-- No anon SELECT on operation_members or operations. The preview is one
-- unclaimed invite token, and it returns nothing once that invite is claimed.
-- 073 is reserved by OI-0355 F1–F3 and is not this file.
-- Not a backup-table change. STAGED_COLUMNS[74] is an empty proof.
BEGIN;

-- Read-only preview for a signed-out visitor who already has the invite token.
-- Bot guard first. A null token returns no row. A claimed or accepted row
-- returns no row (user_id set, or accepted_at set). search_path is empty, so
-- every name is schema-qualified.
CREATE OR REPLACE FUNCTION public.get_invite_preview(p_token uuid)
 RETURNS TABLE(operation_name text, invited_email text, invited_name text, role text)
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public.is_bot() THEN
    RAISE EXCEPTION 'get_invite_preview: not available to a connected assistant'
      USING ERRCODE = '42501';
  END IF;
  IF p_token IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT o.name, om.email, om.display_name, om.role
  FROM public.operation_members om
  JOIN public.operations o ON o.id = om.operation_id
  WHERE om.invite_token = p_token
    AND om.user_id IS NULL
    AND om.accepted_at IS NULL
  LIMIT 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_invite_preview(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_invite_preview(uuid) TO anon, authenticated;

-- Carry-forward of claim_pending_invite from 060_bot_connector.sql.
-- CREATE OR REPLACE keeps the existing grants (authenticated only).
-- The invite email match ignores case. The auth checks are unchanged.
CREATE OR REPLACE FUNCTION public.claim_pending_invite(p_email text, p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF public.is_bot() THEN RAISE EXCEPTION 'claim_pending_invite: not available to a connected assistant' USING ERRCODE = '42501'; END IF;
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
  WHERE lower(email) = lower(p_email)
    AND user_id IS NULL;
END;
$function$;

UPDATE public.operations SET schema_version = 74 WHERE schema_version < 74;

COMMIT;
