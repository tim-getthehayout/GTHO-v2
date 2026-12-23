-- Rolls back 074 (invite landing preview and case-insensitive claim_pending_invite).
-- Drops get_invite_preview and restores the 060 claim_pending_invite body.
-- Stamp returns to 73 (073 is applied on prod; 074 is applied only after 073).
BEGIN;

DROP FUNCTION IF EXISTS public.get_invite_preview(uuid);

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
  WHERE email = p_email
    AND user_id IS NULL;
END;
$function$;

UPDATE public.operations SET schema_version = 73 WHERE schema_version = 74;

COMMIT;
