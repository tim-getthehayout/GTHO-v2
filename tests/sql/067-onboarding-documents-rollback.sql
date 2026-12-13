-- #437 PR D Phase 2 D3a — rollback of migration 067 (only with Tim's card; objects first via the Storage API).
BEGIN;
DO $rb$ BEGIN
  IF to_regclass('storage.objects') IS NOT NULL THEN
    DROP POLICY IF EXISTS onboarding_documents_owner_select ON storage.objects;
    DROP POLICY IF EXISTS onboarding_documents_owner_insert ON storage.objects;
    DROP POLICY IF EXISTS onboarding_documents_owner_delete ON storage.objects;
  END IF;
  -- The bucket row is removed with the Storage API after its objects are deleted (never SQL on storage.objects).
END
$rb$;
DROP TABLE IF EXISTS public.onboarding_file_mappings;
DROP TABLE IF EXISTS public.onboarding_files;
DROP FUNCTION IF EXISTS public.onboarding_file_mappings_guard();
DROP FUNCTION IF EXISTS public.onboarding_files_guard();
ALTER TABLE public.operation_setup DROP COLUMN IF EXISTS upload_notice_accepted_by;
ALTER TABLE public.operation_setup DROP COLUMN IF EXISTS upload_notice_accepted_at;
-- Restore the 066 guard body (no notice block).
CREATE OR REPLACE FUNCTION public.operation_setup_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_server boolean := (SELECT auth.uid()) IS NULL;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT v_server AND NOT public.is_operation_owner(NEW.operation_id) THEN
      RAISE EXCEPTION 'setup-owner-required' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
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
UPDATE public.operations SET schema_version = 66 WHERE schema_version = 67;
COMMIT;
