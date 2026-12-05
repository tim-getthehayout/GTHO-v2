-- Rollback for held migration 063 (PGlite fixture only; never run on prod).
BEGIN;
DROP POLICY IF EXISTS connector_look_only_insert ON public.animal_lactation_periods;
DROP POLICY IF EXISTS connector_look_only_update ON public.animal_lactation_periods;
DROP POLICY IF EXISTS connector_look_only_delete ON public.animal_lactation_periods;
DROP POLICY IF EXISTS connector_gate ON public.animal_lactation_periods;
DROP POLICY IF EXISTS animal_lactation_periods_select ON public.animal_lactation_periods;
DROP POLICY IF EXISTS animal_lactation_periods_insert ON public.animal_lactation_periods;
DROP POLICY IF EXISTS animal_lactation_periods_update ON public.animal_lactation_periods;
DROP POLICY IF EXISTS animal_lactation_periods_delete ON public.animal_lactation_periods;
DROP TABLE IF EXISTS public.animal_lactation_periods;
UPDATE public.operations SET schema_version = 62 WHERE schema_version = 63;
COMMIT;
