BEGIN;
DROP TRIGGER IF EXISTS operation_setup_items_guard ON public.operation_setup_items;
DROP TRIGGER IF EXISTS operation_setup_guard ON public.operation_setup;
DROP FUNCTION IF EXISTS public.operation_setup_items_guard();
DROP FUNCTION IF EXISTS public.operation_setup_guard();
DROP TABLE IF EXISTS public.operation_setup_items;
DROP TABLE IF EXISTS public.operation_setup;
DROP TABLE IF EXISTS public.operation_setup_cutover;
ALTER TABLE public.connector_audit_events
  DROP CONSTRAINT IF EXISTS connector_audit_events_action_check;
ALTER TABLE public.connector_audit_events
  ADD CONSTRAINT connector_audit_events_action_check
  CHECK (action IN (
    'provision','reuse','approve','approve_failed','refused','disconnect','auth_revoked',
    'owner_left','member_removed','onboarding_start','onboarding_end','onboarding_expired',
    'access_changed','assignee_left','onboarding_extended'));
UPDATE public.operations SET schema_version = 65 WHERE schema_version = 66;
COMMIT;
