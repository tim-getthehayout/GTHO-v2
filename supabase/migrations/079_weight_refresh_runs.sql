-- Migration 079: weight refresh runs (cross-device undo for Refresh past weights).
-- Brief: session_briefs/ANIMALS_BATCH_CANCEL_AND_FILTERED_PAST_WEIGHT_REFRESH_2026-12-27.md.
-- FILE ONLY until Tim's apply card with a verified pre-079 backup.
-- Adds 1 table (connector_gate, so the restrictive connector_gate count rises by 1).
-- No backfill. Held: HELD_SCHEMA_VERSIONS = [79], RELEASED_SCHEMA_VERSION = 78.

BEGIN;

CREATE OR REPLACE FUNCTION public.weight_refresh_affected_windows_ok(doc jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  elem jsonb;
  wid text;
  prev_n numeric;
  written_n numeric;
BEGIN
  IF doc IS NULL OR jsonb_typeof(doc) <> 'array' OR jsonb_array_length(doc) < 1 THEN
    RETURN false;
  END IF;
  FOR elem IN SELECT value FROM jsonb_array_elements(doc)
  LOOP
    IF jsonb_typeof(elem) <> 'object' THEN
      RETURN false;
    END IF;
    wid := elem->>'window_id';
    IF wid IS NULL OR wid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RETURN false;
    END IF;
    IF jsonb_typeof(elem->'prev_avg_weight_kg') <> 'number'
       OR jsonb_typeof(elem->'written_avg_weight_kg') <> 'number' THEN
      RETURN false;
    END IF;
    prev_n := (elem->>'prev_avg_weight_kg')::numeric;
    written_n := (elem->>'written_avg_weight_kg')::numeric;
    IF prev_n <= 0 OR written_n <= 0 THEN
      RETURN false;
    END IF;
  END LOOP;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.weight_refresh_affected_windows_ok(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.weight_refresh_affected_windows_ok(jsonb) TO authenticated;

CREATE TABLE IF NOT EXISTS public.weight_refresh_runs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id     uuid NOT NULL REFERENCES public.operations(id),
  created_by       uuid NULL DEFAULT auth.uid(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  date_from        date NOT NULL,
  date_to          date NOT NULL,
  filter_summary   jsonb NOT NULL,
  affected_windows jsonb NOT NULL,
  undone_at        timestamptz NULL,
  undone_by        uuid NULL,
  undo_result      jsonb NULL,
  CONSTRAINT weight_refresh_runs_dates_ck CHECK (date_to >= date_from),
  CONSTRAINT weight_refresh_runs_filter_summary_ck CHECK (jsonb_typeof(filter_summary) = 'object'),
  CONSTRAINT weight_refresh_runs_affected_windows_ck CHECK (public.weight_refresh_affected_windows_ok(affected_windows))
);

CREATE INDEX IF NOT EXISTS idx_weight_refresh_runs_op_created
  ON public.weight_refresh_runs (operation_id, created_at DESC);

COMMENT ON TABLE public.weight_refresh_runs IS
  'One Refresh past weights save. Owner/admin only. Undo sets undone_at once. The app never deletes a row.';

CREATE OR REPLACE FUNCTION public.stamp_weight_refresh_run_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.stamp_weight_refresh_run_updated_at() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS weight_refresh_runs_updated_at ON public.weight_refresh_runs;
CREATE TRIGGER weight_refresh_runs_updated_at
  BEFORE UPDATE ON public.weight_refresh_runs
  FOR EACH ROW EXECUTE FUNCTION public.stamp_weight_refresh_run_updated_at();

CREATE OR REPLACE FUNCTION public.guard_weight_refresh_run_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.operation_id IS DISTINCT FROM OLD.operation_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.date_from IS DISTINCT FROM OLD.date_from
     OR NEW.date_to IS DISTINCT FROM OLD.date_to
     OR NEW.filter_summary IS DISTINCT FROM OLD.filter_summary
     OR NEW.affected_windows IS DISTINCT FROM OLD.affected_windows
  THEN
    RAISE EXCEPTION 'weight_refresh_runs: immutable columns cannot change' USING ERRCODE = '42501';
  END IF;
  IF OLD.undone_at IS NOT NULL AND NEW.undone_at IS DISTINCT FROM OLD.undone_at THEN
    RAISE EXCEPTION 'weight_refresh_runs: undone_at cannot change once set' USING ERRCODE = '42501';
  END IF;
  IF (NEW.undone_at IS NULL) <> (NEW.undone_by IS NULL) THEN
    RAISE EXCEPTION 'weight_refresh_runs: undone_at and undone_by must be set together' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_weight_refresh_run_update() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS weight_refresh_runs_guard_update ON public.weight_refresh_runs;
CREATE TRIGGER weight_refresh_runs_guard_update
  BEFORE UPDATE ON public.weight_refresh_runs
  FOR EACH ROW EXECUTE FUNCTION public.guard_weight_refresh_run_update();

ALTER TABLE public.weight_refresh_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS weight_refresh_runs_select ON public.weight_refresh_runs;
CREATE POLICY weight_refresh_runs_select ON public.weight_refresh_runs
  FOR SELECT TO authenticated
  USING (public.is_operation_admin(operation_id));
DROP POLICY IF EXISTS weight_refresh_runs_insert ON public.weight_refresh_runs;
CREATE POLICY weight_refresh_runs_insert ON public.weight_refresh_runs
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_admin(operation_id));
DROP POLICY IF EXISTS weight_refresh_runs_update ON public.weight_refresh_runs;
CREATE POLICY weight_refresh_runs_update ON public.weight_refresh_runs
  FOR UPDATE TO authenticated
  USING (public.is_operation_admin(operation_id))
  WITH CHECK (public.is_operation_admin(operation_id));
DROP POLICY IF EXISTS weight_refresh_runs_delete ON public.weight_refresh_runs;
CREATE POLICY weight_refresh_runs_delete ON public.weight_refresh_runs
  FOR DELETE TO authenticated
  USING (public.is_operation_admin(operation_id));

DO $gate$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['weight_refresh_runs'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS connector_gate ON public.%I', t);
    EXECUTE format('CREATE POLICY connector_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING (NOT (SELECT public.is_bot()) OR (SELECT public.connector_gate_open())) '
      'WITH CHECK (NOT (SELECT public.is_bot()) OR (SELECT public.connector_gate_open()))', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', t);

    IF EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'connector_can_save' AND p.pronargs = 0
    ) THEN
      EXECUTE format('DROP POLICY IF EXISTS connector_look_only_insert ON public.%I', t);
      EXECUTE format('CREATE POLICY connector_look_only_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated '
        'WITH CHECK (NOT (SELECT public.is_bot()) OR (SELECT public.connector_can_save()))', t);
      EXECUTE format('DROP POLICY IF EXISTS connector_look_only_update ON public.%I', t);
      EXECUTE format('CREATE POLICY connector_look_only_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated '
        'USING (NOT (SELECT public.is_bot()) OR (SELECT public.connector_can_save())) '
        'WITH CHECK (NOT (SELECT public.is_bot()) OR (SELECT public.connector_can_save()))', t);
      EXECUTE format('DROP POLICY IF EXISTS connector_look_only_delete ON public.%I', t);
      EXECUTE format('CREATE POLICY connector_look_only_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated '
        'USING (NOT (SELECT public.is_bot()) OR (SELECT public.connector_can_save()))', t);
    END IF;
  END LOOP;
END
$gate$;

UPDATE public.operations SET schema_version = 79 WHERE schema_version < 79;

COMMIT;
