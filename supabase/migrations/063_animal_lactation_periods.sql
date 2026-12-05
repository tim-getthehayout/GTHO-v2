-- WRITTEN ONLY / NOT APPLIED. Tim's explicit yes + verified backup required
-- (AGENTS.md Migration Execution Rule).
-- #612 Part 2: animal_lactation_periods (dated lactation cohorts for female
-- bulk lots). Brief: session_briefs/DRY_LACTATING_STATUS_612_2026-12-04.md
-- §3.2 (LOCKED Q-B1 A, Q-B2 A). Slot 063.
-- Held release: the compiled client ceiling stays 62 until this apply is
-- verified; a separate release PR then raises it to include 63.
-- 064 is reserved for #437 PR C. This file adds PR C's connector_look_only_*
-- policy trio on the new table only when public.connector_can_save() already
-- exists, so either apply order with 064 is safe.
-- Do not bump RELEASED in the Part 2 code PR.

BEGIN;

CREATE TABLE IF NOT EXISTS public.animal_lactation_periods (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id  uuid NOT NULL REFERENCES public.operations(id),
  animal_id     uuid NOT NULL REFERENCES public.animals(id),
  head_count    integer NOT NULL,
  start_date    date NOT NULL,
  end_date      date,
  calved_on     date NOT NULL,
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT animal_lactation_periods_head_count_ck CHECK (head_count > 0),
  CONSTRAINT animal_lactation_periods_end_date_ck CHECK (end_date IS NULL OR end_date > start_date),
  CONSTRAINT animal_lactation_periods_calved_on_ck CHECK (calved_on <= start_date)
);

CREATE INDEX IF NOT EXISTS idx_animal_lactation_periods_op
  ON public.animal_lactation_periods (operation_id);
CREATE INDEX IF NOT EXISTS idx_animal_lactation_periods_animal_start
  ON public.animal_lactation_periods (animal_id, start_date);

ALTER TABLE public.animal_lactation_periods ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS animal_lactation_periods_select ON public.animal_lactation_periods;
CREATE POLICY animal_lactation_periods_select ON public.animal_lactation_periods FOR SELECT TO authenticated
  USING (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL));

DROP POLICY IF EXISTS animal_lactation_periods_insert ON public.animal_lactation_periods;
CREATE POLICY animal_lactation_periods_insert ON public.animal_lactation_periods FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS animal_lactation_periods_update ON public.animal_lactation_periods;
CREATE POLICY animal_lactation_periods_update ON public.animal_lactation_periods FOR UPDATE TO authenticated
  USING (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL))
  WITH CHECK (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL));

DROP POLICY IF EXISTS animal_lactation_periods_delete ON public.animal_lactation_periods;
CREATE POLICY animal_lactation_periods_delete ON public.animal_lactation_periods FOR DELETE TO authenticated
  USING (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL));

-- 060 bot guard: restrictive connector_gate, same as the 060 loop over pg_tables.
DROP POLICY IF EXISTS connector_gate ON public.animal_lactation_periods;
CREATE POLICY connector_gate ON public.animal_lactation_periods AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT (SELECT public.is_bot()) OR (SELECT public.connector_gate_open()))
  WITH CHECK (NOT (SELECT public.is_bot()) OR (SELECT public.connector_gate_open()));

-- 057: revoke anon writes on the new table (057 covered tables that existed then).
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON TABLE public.animal_lactation_periods FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.animal_lactation_periods TO authenticated;

-- #437 PR C look-only trio, only when connector_can_save() already exists (064 applied first).
DO $look$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'connector_can_save'
      AND p.pronargs = 0
  ) THEN
    EXECUTE 'DROP POLICY IF EXISTS connector_look_only_insert ON public.animal_lactation_periods';
    EXECUTE $p$
      CREATE POLICY connector_look_only_insert ON public.animal_lactation_periods
        AS RESTRICTIVE FOR INSERT TO authenticated
        WITH CHECK (NOT (SELECT public.is_bot()) OR (SELECT public.connector_can_save()))
    $p$;
    EXECUTE 'DROP POLICY IF EXISTS connector_look_only_update ON public.animal_lactation_periods';
    EXECUTE $p$
      CREATE POLICY connector_look_only_update ON public.animal_lactation_periods
        AS RESTRICTIVE FOR UPDATE TO authenticated
        USING (NOT (SELECT public.is_bot()) OR (SELECT public.connector_can_save()))
        WITH CHECK (NOT (SELECT public.is_bot()) OR (SELECT public.connector_can_save()))
    $p$;
    EXECUTE 'DROP POLICY IF EXISTS connector_look_only_delete ON public.animal_lactation_periods';
    EXECUTE $p$
      CREATE POLICY connector_look_only_delete ON public.animal_lactation_periods
        AS RESTRICTIVE FOR DELETE TO authenticated
        USING (NOT (SELECT public.is_bot()) OR (SELECT public.connector_can_save()))
    $p$;
  END IF;
END
$look$;

UPDATE public.operations SET schema_version = 63 WHERE schema_version < 63;

COMMIT;
