-- Migration 067: guided-setup document import storage (#437 PR D Phase 2, slice D3a, M2).
-- Brief: session_briefs/PR_D_PHASE2_DOCUMENT_IMPORT_OI-0313_2026-12-12.md §4.7, §4.8, §7, §13.2, §14
-- (Design D3a rulings, Dec 13). FILE ONLY until Tim's apply card with a verified backup (G1).
-- Adds: private bucket onboarding-documents, owner-only storage.objects policies, onboarding_files,
-- onboarding_file_mappings (narrow: no draft-row state), and the once-per-farm upload notice columns
-- on operation_setup. No audit action is added (ruling 16). Not in BACKUP_TABLES, not synced.
BEGIN;

-- 1. Files. One row per uploaded spreadsheet (D3a); photo and pdf_page rows arrive with D3b/D3c.
CREATE TABLE IF NOT EXISTS public.onboarding_files (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id  uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
  session_id    uuid NOT NULL REFERENCES public.onboarding_sessions(id) ON DELETE CASCADE,
  label         text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  kind          text NOT NULL CHECK (kind IN ('spreadsheet','photo','pdf_page')),
  parent_id     uuid REFERENCES public.onboarding_files(id) ON DELETE CASCADE,
  page          integer CHECK (page IS NULL OR page >= 1),
  byte_size     integer NOT NULL CHECK (byte_size > 0),
  row_count     integer CHECK (row_count IS NULL OR row_count >= 0),
  status        text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading','ready','read','failed','deleted')),
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  delete_after  timestamptz
);
CREATE INDEX IF NOT EXISTS onboarding_files_operation_idx ON public.onboarding_files (operation_id);
CREATE INDEX IF NOT EXISTS onboarding_files_session_idx ON public.onboarding_files (session_id);
CREATE INDEX IF NOT EXISTS onboarding_files_delete_after_idx ON public.onboarding_files (delete_after)
  WHERE delete_after IS NOT NULL AND status <> 'deleted';
COMMENT ON TABLE public.onboarding_files IS
  '#437 PR D Phase 2 / 067: files added to a guided-setup chat (owner only). Not in BACKUP_TABLES, not synced, not on devices.';

-- 2. Confirmed column mappings (ruling 1). Narrow: the mapping as data, its hash, status and the
-- farmer's left-out rows. D3-M1's draft table is separate and may reference mapping id.
CREATE TABLE IF NOT EXISTS public.onboarding_file_mappings (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id   uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
  file_id        uuid NOT NULL REFERENCES public.onboarding_files(id) ON DELETE CASCADE,
  table_name     text NOT NULL CHECK (table_name IN ('locations','groups','animals','feed_types','batches')),
  mapping        jsonb NOT NULL CHECK (jsonb_typeof(mapping) = 'object'),
  hash           text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  status         text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','confirmed','replaced')),
  left_out_rows  integer[] NOT NULL DEFAULT '{}',
  -- The card plan frozen when the farmer confirms the mapping (review B1/B2): each card's file row
  -- numbers, the membership runs and the file-wide counts. Cards never repartition after an Approve.
  plan           jsonb CHECK (plan IS NULL OR jsonb_typeof(plan) = 'object'),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS onboarding_file_mappings_file_idx ON public.onboarding_file_mappings (file_id);
COMMENT ON TABLE public.onboarding_file_mappings IS
  '#437 PR D Phase 2 / 067: column mappings of an uploaded file (owner only). No draft-row state.';

-- 3. Guard: ids immutable, updated_at stamped, a file's session and a mapping's file stay on its operation.
-- Two guards, one per table: PL/pgSQL resolves every NEW.<field> in an expression, so a shared
-- function would fail on the column the other table lacks.
CREATE OR REPLACE FUNCTION public.onboarding_files_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id <> OLD.id OR NEW.operation_id <> OLD.operation_id OR NEW.session_id <> OLD.session_id) THEN
    RAISE EXCEPTION 'onboarding-file-immutable' USING ERRCODE = '42501';
  END IF;
  -- Review N5: a file's session belongs to the same farm.
  IF TG_OP = 'INSERT' AND NOT EXISTS (SELECT 1 FROM public.onboarding_sessions s WHERE s.id = NEW.session_id AND s.operation_id = NEW.operation_id) THEN
    RAISE EXCEPTION 'onboarding-file-operation' USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION public.onboarding_file_mappings_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id <> OLD.id OR NEW.operation_id <> OLD.operation_id OR NEW.file_id <> OLD.file_id) THEN
    RAISE EXCEPTION 'onboarding-file-immutable' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.onboarding_files f WHERE f.id = NEW.file_id AND f.operation_id = NEW.operation_id) THEN
    RAISE EXCEPTION 'onboarding-mapping-operation' USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.onboarding_files_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.onboarding_file_mappings_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS onboarding_files_guard ON public.onboarding_files;
CREATE TRIGGER onboarding_files_guard BEFORE INSERT OR UPDATE ON public.onboarding_files
  FOR EACH ROW EXECUTE FUNCTION public.onboarding_files_guard();
DROP TRIGGER IF EXISTS onboarding_file_mappings_guard ON public.onboarding_file_mappings;
CREATE TRIGGER onboarding_file_mappings_guard BEFORE INSERT OR UPDATE ON public.onboarding_file_mappings
  FOR EACH ROW EXECUTE FUNCTION public.onboarding_file_mappings_guard();

ALTER TABLE public.onboarding_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_file_mappings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.onboarding_files FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.onboarding_file_mappings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.onboarding_files TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.onboarding_file_mappings TO authenticated;

DO $own$
DECLARE
  t text;
  c text;
BEGIN
  FOREACH t IN ARRAY ARRAY['onboarding_files','onboarding_file_mappings'] LOOP
    FOREACH c IN ARRAY ARRAY['select','insert','update','delete'] LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_owner_' || c, t);
    END LOOP;
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated '
      'USING (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()))', t || '_owner_select', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated '
      'WITH CHECK (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()))', t || '_owner_insert', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated '
      'USING (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot())) '
      'WITH CHECK (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()))', t || '_owner_update', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated '
      'USING (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()))', t || '_owner_delete', t);
    -- AGENTS.md rule 6d: the restrictive onboarding-live policy (same text as 065 / 066).
    EXECUTE format('DROP POLICY IF EXISTS connector_onboarding_live ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY connector_onboarding_live ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING (NOT (SELECT public.is_bot()) OR (SELECT public.connector_session_live())) '
      'WITH CHECK (NOT (SELECT public.is_bot()) OR (SELECT public.connector_session_live()))', t);
  END LOOP;
END
$own$;

-- 5. Once-per-farm upload notice (ruling 7, Q-U1 A), written by the owner through the 066 guard.
ALTER TABLE public.operation_setup ADD COLUMN IF NOT EXISTS upload_notice_accepted_at timestamptz;
ALTER TABLE public.operation_setup ADD COLUMN IF NOT EXISTS upload_notice_accepted_by uuid;

CREATE OR REPLACE FUNCTION public.operation_setup_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_server boolean := (SELECT auth.uid()) IS NULL;   -- service_role / table owner: no JWT subject
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT v_server AND NOT public.is_operation_owner(NEW.operation_id) THEN
      RAISE EXCEPTION 'setup-owner-required' USING ERRCODE = '42501';
    END IF;
    IF NEW.upload_notice_accepted_at IS NOT NULL AND NOT v_server THEN
      NEW.upload_notice_accepted_at := now();
      NEW.upload_notice_accepted_by := auth.uid();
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
  -- 067: the notice is accepted once by the owner; the stamp and who are set here, never cleared.
  IF NEW.upload_notice_accepted_at IS DISTINCT FROM OLD.upload_notice_accepted_at
     OR NEW.upload_notice_accepted_by IS DISTINCT FROM OLD.upload_notice_accepted_by THEN
    IF OLD.upload_notice_accepted_at IS NOT NULL THEN
      NEW.upload_notice_accepted_at := OLD.upload_notice_accepted_at;
      NEW.upload_notice_accepted_by := OLD.upload_notice_accepted_by;
    ELSIF NOT v_server THEN
      IF NOT public.is_operation_owner(NEW.operation_id) THEN
        RAISE EXCEPTION 'setup-owner-required' USING ERRCODE = '42501';
      END IF;
      NEW.upload_notice_accepted_at := now();
      NEW.upload_notice_accepted_by := auth.uid();
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.operation_setup_guard() FROM PUBLIC, anon, authenticated;

-- 6. Private bucket and owner-only object policies (§4.7). Guarded so a database without the
-- storage schema (PGlite test harness without the stub) still loads. Path:
-- <operation_id>/<session_id>/<file_id>/<kind>. No update policy (objects are immutable); no anon.
DO $bucket$ BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('onboarding-documents', 'onboarding-documents', false, 8388608, ARRAY['image/jpeg','application/json'])
    ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;
  IF to_regclass('storage.objects') IS NOT NULL THEN
    DROP POLICY IF EXISTS onboarding_documents_owner_select ON storage.objects;
    DROP POLICY IF EXISTS onboarding_documents_owner_insert ON storage.objects;
    DROP POLICY IF EXISTS onboarding_documents_owner_delete ON storage.objects;
    CREATE POLICY onboarding_documents_owner_select ON storage.objects FOR SELECT TO authenticated
      USING (bucket_id = 'onboarding-documents' AND name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
             AND public.is_operation_owner(((storage.foldername(name))[1])::uuid) AND NOT (SELECT public.is_bot()));
    CREATE POLICY onboarding_documents_owner_insert ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'onboarding-documents' AND name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
             AND public.is_operation_owner(((storage.foldername(name))[1])::uuid) AND NOT (SELECT public.is_bot()));
    CREATE POLICY onboarding_documents_owner_delete ON storage.objects FOR DELETE TO authenticated
      USING (bucket_id = 'onboarding-documents' AND name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
             AND public.is_operation_owner(((storage.foldername(name))[1])::uuid) AND NOT (SELECT public.is_bot()));
  END IF;
END
$bucket$;

-- 7. Stamp.
UPDATE public.operations SET schema_version = 67 WHERE schema_version < 67;

COMMIT;
