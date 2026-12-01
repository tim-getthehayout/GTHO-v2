-- WRITTEN ONLY / NOT APPLIED. Applying needs a verified backup plus Tim's
-- separate yes (AGENTS.md Migration Execution Rule). Never run this from a
-- build session; prod v2 is SELECT-only for GTHO Build.
-- Held release (044 pattern): HELD_SCHEMA_VERSIONS = [56], the compiled ceiling stays 55.
-- Rollback SQL (restores the 020 state exactly) is in the brief, section 4; it is not a migration file.
-- Migration 056: owner/admin RLS on operation_members (#536, Tim t1834s7287 Iv1).
-- Replaces the four self-only 020 policies (OI-0058). Helpers are SECURITY DEFINER so the
-- policies never query operation_members through RLS (no recursion). Policy/trigger only:
-- no column change. Brief: session_briefs/MEMBER_RLS_056_2026-12-01.md.
BEGIN;

-- 1. Helpers --------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_operation_member(p_operation_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.operation_members m
    WHERE m.operation_id = p_operation_id
      AND m.user_id = auth.uid()
      AND m.accepted_at IS NOT NULL);
$$;

CREATE OR REPLACE FUNCTION public.is_operation_admin(p_operation_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.operation_members m
    WHERE m.operation_id = p_operation_id
      AND m.user_id = auth.uid()
      AND m.accepted_at IS NOT NULL
      AND m.role IN ('owner', 'admin'));
$$;

CREATE OR REPLACE FUNCTION public.is_operation_owner(p_operation_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.operation_members m
    WHERE m.operation_id = p_operation_id
      AND m.user_id = auth.uid()
      AND m.accepted_at IS NOT NULL
      AND m.role = 'owner');
$$;

-- Any row at all (accepted or pending) for the operation: blocks bootstrap on a farm that has members.
CREATE OR REPLACE FUNCTION public.operation_has_members(p_operation_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.operation_members m WHERE m.operation_id = p_operation_id);
$$;

-- The upsert branch: this id already exists in this same operation.
CREATE OR REPLACE FUNCTION public.operation_member_row_exists(p_id uuid, p_operation_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.operation_members m WHERE m.id = p_id AND m.operation_id = p_operation_id);
$$;

REVOKE ALL ON FUNCTION public.is_operation_member(uuid)               FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_operation_admin(uuid)                FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_operation_owner(uuid)                FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.operation_has_members(uuid)             FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.operation_member_row_exists(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_operation_member(uuid)               TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_operation_admin(uuid)                TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_operation_owner(uuid)                TO authenticated;
GRANT EXECUTE ON FUNCTION public.operation_has_members(uuid)             TO authenticated;
GRANT EXECUTE ON FUNCTION public.operation_member_row_exists(uuid, uuid) TO authenticated;

-- 2. Replace the 020 policies (names verified in 020 and prod pg_policies) -------------
DROP POLICY IF EXISTS operation_members_select ON public.operation_members;
DROP POLICY IF EXISTS operation_members_insert ON public.operation_members;
DROP POLICY IF EXISTS operation_members_update ON public.operation_members;
DROP POLICY IF EXISTS operation_members_delete ON public.operation_members;

-- TO authenticated: anon gets no policy, so it sees nothing and never calls a helper it can't execute.
CREATE POLICY operation_members_select ON public.operation_members FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.is_operation_member(operation_id));

CREATE POLICY operation_members_insert ON public.operation_members FOR INSERT TO authenticated
  WITH CHECK (
    -- (a) owner/admin creates a pending invite
    (public.is_operation_admin(operation_id)
      AND user_id IS NULL AND accepted_at IS NULL
      AND role IN ('admin', 'team_member'))
    -- (b) onboarding bootstrap: self as owner of an operation that has no member rows
    OR (user_id = (SELECT auth.uid()) AND role = 'owner'
      AND NOT public.operation_has_members(operation_id))
    -- (c) upsert of an existing row in the same operation (sync queue); UPDATE policy + trigger decide
    OR (public.operation_member_row_exists(id, operation_id)
      AND (user_id = (SELECT auth.uid()) OR public.is_operation_admin(operation_id)))
  );

CREATE POLICY operation_members_update ON public.operation_members FOR UPDATE TO authenticated
  USING      (public.is_operation_admin(operation_id) OR user_id = (SELECT auth.uid()))
  WITH CHECK (public.is_operation_admin(operation_id) OR user_id = (SELECT auth.uid()));

CREATE POLICY operation_members_delete ON public.operation_members FOR DELETE TO authenticated
  USING (
    (public.is_operation_owner(operation_id) AND user_id IS DISTINCT FROM (SELECT auth.uid()))
    OR (public.is_operation_admin(operation_id) AND role <> 'owner'
      AND (role = 'team_member' OR user_id IS NULL))
  );

-- 3. Column guard ----------------------------------------------------------------------
-- SECURITY INVOKER on purpose: current_user is the caller's role. Client requests run as
-- 'authenticated' (or 'anon'); the 016 claim RPCs run as their owner (postgres), and service_role
-- and migrations are privileged too, so those paths skip the client rules and claim keeps working.
CREATE OR REPLACE FUNCTION public.guard_operation_member_update()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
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
$$;

REVOKE ALL ON FUNCTION public.guard_operation_member_update() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS operation_members_update_guard ON public.operation_members;
CREATE TRIGGER operation_members_update_guard
  BEFORE UPDATE ON public.operation_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_operation_member_update();

UPDATE public.operations SET schema_version = 56 WHERE schema_version < 56;

COMMIT;
