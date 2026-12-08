-- Migration 066: guided-setup lifecycle and persisted checklist (#437 P6f).
-- Brief: session_briefs/ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md (LOCKED, Tim card t2090s8349).
-- FILE ONLY until Tim's apply card. The backfill (step 7) is a data write: verified backup first.
BEGIN;

-- 1. Lifecycle, one row per operation.
CREATE TABLE IF NOT EXISTS public.operation_setup (
  operation_id       uuid PRIMARY KEY REFERENCES public.operations(id) ON DELETE CASCADE,
  status             text NOT NULL DEFAULT 'not_started'
                     CHECK (status IN ('not_started','in_progress','completed','dismissed')),
  status_reason      text CHECK (status_reason IS NULL OR status_reason IN ('existing_farm')),
  status_changed_at  timestamptz NOT NULL DEFAULT now(),
  status_changed_by  uuid,
  completed_at       timestamptz,
  completed_by       uuid,
  dismissed_at       timestamptz,
  dismissed_by       uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  -- Dec 8 Build clarification Q1: a backfill row (status_reason = 'existing_farm') may have
  -- completed_at set and completed_by NULL (no person finished it). IS NOT DISTINCT FROM, not '=',
  -- because a CHECK passes on NULL and status_reason is NULL on every row that is not a backfill.
  CONSTRAINT operation_setup_completed_pair CHECK (
    (completed_at IS NULL AND completed_by IS NULL)
    OR (completed_at IS NOT NULL AND completed_by IS NOT NULL)
    OR (status_reason IS NOT DISTINCT FROM 'existing_farm'
        AND completed_at IS NOT NULL AND completed_by IS NULL)
  ),
  CONSTRAINT operation_setup_dismissed_pair CHECK ((dismissed_at IS NULL) = (dismissed_by IS NULL))
);
COMMENT ON TABLE public.operation_setup IS
  '#437 P6f / 066: guided-setup lifecycle per operation. Not in BACKUP_TABLES and not in the sync registry.';

-- 2. Stored checklist item states. "untouched" is the absence of a row.
CREATE TABLE IF NOT EXISTS public.operation_setup_items (
  operation_id  uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
  item_id       text NOT NULL CHECK (item_id IN (
                  'grazing','feeding','nutrient_prices','season','reporting','breeding','dairy',
                  'locations','groups','animal_classes','animals','feed_types','batches')),
  state         text NOT NULL CHECK (state IN ('answered','skipped')),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    uuid,
  PRIMARY KEY (operation_id, item_id)
);
COMMENT ON TABLE public.operation_setup_items IS
  '#437 P6f / 066: stored checklist item states per operation (answered, skipped). Data-area progress is computed on read, never stored.';

-- 3. Cutover moment (one row).
CREATE TABLE IF NOT EXISTS public.operation_setup_cutover (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  cutover_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.operation_setup_cutover (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- 4. Guard: who may change status, and which transitions are allowed.
CREATE OR REPLACE FUNCTION public.operation_setup_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_server boolean := (SELECT auth.uid()) IS NULL;   -- service_role / table owner: no JWT subject
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT v_server AND NOT public.is_operation_owner(NEW.operation_id) THEN
      RAISE EXCEPTION 'setup-owner-required' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF NEW.operation_id <> OLD.operation_id THEN
    RAISE EXCEPTION 'setup-operation-immutable' USING ERRCODE = '42501';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT v_server AND NOT public.is_operation_owner(NEW.operation_id) THEN
      RAISE EXCEPTION 'setup-owner-required' USING ERRCODE = '42501';
    END IF;
    IF NOT (
         (OLD.status = 'not_started' AND NEW.status IN ('in_progress','dismissed'))
      OR (OLD.status = 'in_progress' AND NEW.status IN ('completed','dismissed'))
      OR (OLD.status IN ('completed','dismissed') AND NEW.status = 'in_progress')
    ) THEN
      RAISE EXCEPTION 'setup-transition-invalid' USING ERRCODE = 'P0001';
    END IF;
    NEW.status_changed_at := now();
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.operation_setup_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS operation_setup_guard ON public.operation_setup;
CREATE TRIGGER operation_setup_guard
  BEFORE INSERT OR UPDATE ON public.operation_setup
  FOR EACH ROW EXECUTE FUNCTION public.operation_setup_guard();

-- Items: stamp updated_at; only an owner (or the server) writes.
CREATE OR REPLACE FUNCTION public.operation_setup_items_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_server boolean := (SELECT auth.uid()) IS NULL;
  v_op uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.operation_id ELSE NEW.operation_id END;
BEGIN
  IF NOT v_server AND NOT public.is_operation_owner(v_op) THEN
    RAISE EXCEPTION 'setup-owner-required' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.operation_setup_items_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS operation_setup_items_guard ON public.operation_setup_items;
CREATE TRIGGER operation_setup_items_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.operation_setup_items
  FOR EACH ROW EXECUTE FUNCTION public.operation_setup_items_guard();

-- 5. RLS. Read: accepted human members. Write: accepted owners. Bots and anon: nothing.
ALTER TABLE public.operation_setup         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operation_setup_items   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operation_setup_cutover ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.operation_setup         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.operation_setup_items   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.operation_setup_cutover FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.operation_setup       TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.operation_setup_items TO authenticated;
-- operation_setup_cutover: no grant to authenticated; read by the function as service_role only.
-- No DELETE on operation_setup: a lifecycle row is never removed by the app (operations cascade only).

DROP POLICY IF EXISTS operation_setup_select ON public.operation_setup;
CREATE POLICY operation_setup_select ON public.operation_setup FOR SELECT TO authenticated
  USING (public.is_operation_member(operation_id) AND NOT (SELECT public.is_bot()));
DROP POLICY IF EXISTS operation_setup_insert ON public.operation_setup;
CREATE POLICY operation_setup_insert ON public.operation_setup FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()));
DROP POLICY IF EXISTS operation_setup_update ON public.operation_setup;
CREATE POLICY operation_setup_update ON public.operation_setup FOR UPDATE TO authenticated
  USING (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()))
  WITH CHECK (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()));

DROP POLICY IF EXISTS operation_setup_items_select ON public.operation_setup_items;
CREATE POLICY operation_setup_items_select ON public.operation_setup_items FOR SELECT TO authenticated
  USING (public.is_operation_member(operation_id) AND NOT (SELECT public.is_bot()));
DROP POLICY IF EXISTS operation_setup_items_insert ON public.operation_setup_items;
CREATE POLICY operation_setup_items_insert ON public.operation_setup_items FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()));
DROP POLICY IF EXISTS operation_setup_items_update ON public.operation_setup_items;
CREATE POLICY operation_setup_items_update ON public.operation_setup_items FOR UPDATE TO authenticated
  USING (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()))
  WITH CHECK (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()));
DROP POLICY IF EXISTS operation_setup_items_delete ON public.operation_setup_items;
CREATE POLICY operation_setup_items_delete ON public.operation_setup_items FOR DELETE TO authenticated
  USING (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()));

-- Restrictive onboarding-live policy on the three new tables (same text as 065 §4; AGENTS.md rule 6d).
DO $live$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['operation_setup','operation_setup_items','operation_setup_cutover'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS connector_onboarding_live ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY connector_onboarding_live ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING (NOT (SELECT public.is_bot()) OR (SELECT public.connector_session_live())) '
      'WITH CHECK (NOT (SELECT public.is_bot()) OR (SELECT public.connector_session_live()))', t);
  END LOOP;
END
$live$;

-- 6. Audit actions (065 list plus three).
ALTER TABLE public.connector_audit_events
  DROP CONSTRAINT IF EXISTS connector_audit_events_action_check;
ALTER TABLE public.connector_audit_events
  ADD CONSTRAINT connector_audit_events_action_check
  CHECK (action IN (
    'provision','reuse','approve','approve_failed','refused','disconnect','auth_revoked',
    'owner_left','member_removed','onboarding_start','onboarding_end','onboarding_expired',
    'access_changed','assignee_left','onboarding_extended',
    'setup_finished','setup_dismissed','setup_reopened'));

-- 7. Backfill (Q-L3 A): every operation that exists now is completed. DATA WRITE.
INSERT INTO public.operation_setup (operation_id, status, status_reason, completed_at)
SELECT o.id, 'completed', 'existing_farm', now()
FROM public.operations o
ON CONFLICT (operation_id) DO NOTHING;
-- completed_by stays NULL for backfilled rows (no person finished them).
-- Allowed by operation_setup_completed_pair (third branch, step 1). completed_at = now() is kept.

-- 8. Stamp.
UPDATE public.operations SET schema_version = 66 WHERE schema_version < 66;

COMMIT;
