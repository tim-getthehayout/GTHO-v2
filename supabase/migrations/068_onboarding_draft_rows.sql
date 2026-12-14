-- Migration 068: guided-setup draft table (#437 PR D Phase 2, D3-M1, M1 / #565).
-- Brief: session_briefs/PR_D_PHASE2_D3M1_DRAFT_TABLE_OI-0313_2026-12-13.md §3.
-- FILE ONLY until Tim's apply card with a verified backup. Not in BACKUP_TABLES, not synced.
BEGIN;

-- 1. One draft per farm: the version counter and the last change (one-level undo).
CREATE TABLE IF NOT EXISTS public.onboarding_drafts (
  operation_id    uuid PRIMARY KEY REFERENCES public.operations(id) ON DELETE CASCADE,
  version         bigint NOT NULL DEFAULT 0 CHECK (version >= 0),
  next_ref        integer NOT NULL DEFAULT 1 CHECK (next_ref >= 1),
  last_change_id  uuid,
  updated_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- 2. Import records (audit: version, hash, who, when; resumable progress).
CREATE TABLE IF NOT EXISTS public.onboarding_draft_imports (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id   uuid NOT NULL REFERENCES public.onboarding_drafts(operation_id) ON DELETE CASCADE,
  session_id     uuid NOT NULL REFERENCES public.onboarding_sessions(id) ON DELETE CASCADE,
  draft_version  bigint NOT NULL CHECK (draft_version >= 0),
  draft_hash     text NOT NULL CHECK (draft_hash ~ '^[0-9a-f]{64}$'),
  status         text NOT NULL DEFAULT 'running' CHECK (status IN ('running','done','stopped')),
  progress       jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(progress) = 'object'),
  stop_reason    text CHECK (stop_reason IS NULL OR char_length(stop_reason) <= 500),
  approved_by    uuid NOT NULL,
  approved_at    timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_draft_imports_one_running
  ON public.onboarding_draft_imports (operation_id) WHERE status = 'running';

-- 3. Draft rows. field_values are as mapped (metric, after date parsing); references stay by
-- name in refs and group_name and are resolved to ids only at import (parent §3.5).
CREATE TABLE IF NOT EXISTS public.onboarding_draft_rows (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id  uuid NOT NULL REFERENCES public.onboarding_drafts(operation_id) ON DELETE CASCADE,
  ref           integer NOT NULL CHECK (ref >= 1),
  session_id    uuid REFERENCES public.onboarding_sessions(id) ON DELETE SET NULL,
  file_id       uuid REFERENCES public.onboarding_files(id) ON DELETE CASCADE,
  mapping_id    uuid REFERENCES public.onboarding_file_mappings(id) ON DELETE SET NULL,
  target_table  text NOT NULL CHECK (target_table IN ('locations','groups','animals','feed_types','batches')),
  source_row    integer CHECK (source_row IS NULL OR source_row >= 1),
  source_page   integer CHECK (source_page IS NULL OR source_page >= 1),
  source_label  text NOT NULL CHECK (char_length(btrim(source_label)) BETWEEN 1 AND 120),
  field_values  jsonb NOT NULL DEFAULT '{}'::jsonb
                CHECK (jsonb_typeof(field_values) = 'object' AND octet_length(field_values::text) <= 65536),
  refs          jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(refs) = 'object'),
  group_name    text CHECK (group_name IS NULL OR char_length(group_name) <= 500),
  -- §15: batches only; the storage location by name, resolved to an id at import.
  storage_location_name text CHECK (storage_location_name IS NULL OR char_length(storage_location_name) <= 500),
  date_joined   date,
  confidence    jsonb CHECK (confidence IS NULL OR jsonb_typeof(confidence) = 'object'),
  status        text NOT NULL DEFAULT 'new'
                CHECK (status IN ('new','duplicate-of-existing','needs-attention','approved','removed')),
  reason        text CHECK (reason IS NULL OR char_length(reason) <= 1000),
  warnings      text[] NOT NULL DEFAULT '{}',
  edited        boolean NOT NULL DEFAULT false,
  change_id     uuid,
  undo          jsonb CHECK (undo IS NULL OR jsonb_typeof(undo) = 'object'),
  import_id     uuid REFERENCES public.onboarding_draft_imports(id) ON DELETE SET NULL,
  saved_id      uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (operation_id, ref)
);
CREATE INDEX IF NOT EXISTS onboarding_draft_rows_view_idx ON public.onboarding_draft_rows (operation_id, target_table, status, ref);
CREATE INDEX IF NOT EXISTS onboarding_draft_rows_file_idx ON public.onboarding_draft_rows (file_id) WHERE file_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS onboarding_draft_rows_change_idx ON public.onboarding_draft_rows (operation_id, change_id) WHERE change_id IS NOT NULL;
COMMENT ON TABLE public.onboarding_draft_rows IS
  '#437 PR D / 068 (M1): the farm''s guided-setup draft (owner only). Not farm data. Not in BACKUP_TABLES, not synced, not on devices.';

-- 4. Guards: one function per table (067 ruling 21). Ids and farm immutable; linked session,
-- file and mapping must be on the same farm; updated_at stamped.
CREATE OR REPLACE FUNCTION public.onboarding_drafts_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.operation_id <> OLD.operation_id THEN
    RAISE EXCEPTION 'onboarding-draft-immutable' USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION public.onboarding_draft_imports_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id <> OLD.id OR NEW.operation_id <> OLD.operation_id OR NEW.session_id <> OLD.session_id
     OR NEW.draft_version <> OLD.draft_version OR NEW.draft_hash <> OLD.draft_hash
     OR NEW.approved_by <> OLD.approved_by OR NEW.approved_at <> OLD.approved_at) THEN
    RAISE EXCEPTION 'onboarding-draft-immutable' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (SELECT 1 FROM public.onboarding_sessions s WHERE s.id = NEW.session_id AND s.operation_id = NEW.operation_id) THEN
    RAISE EXCEPTION 'onboarding-draft-operation' USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION public.onboarding_draft_rows_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id <> OLD.id OR NEW.operation_id <> OLD.operation_id OR NEW.ref <> OLD.ref
     OR NEW.file_id IS DISTINCT FROM OLD.file_id OR NEW.target_table <> OLD.target_table) THEN
    RAISE EXCEPTION 'onboarding-draft-immutable' USING ERRCODE = '42501';
  END IF;
  IF NEW.session_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.onboarding_sessions s WHERE s.id = NEW.session_id AND s.operation_id = NEW.operation_id) THEN
    RAISE EXCEPTION 'onboarding-draft-operation' USING ERRCODE = '42501';
  END IF;
  IF NEW.file_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.onboarding_files f WHERE f.id = NEW.file_id AND f.operation_id = NEW.operation_id) THEN
    RAISE EXCEPTION 'onboarding-draft-operation' USING ERRCODE = '42501';
  END IF;
  IF NEW.mapping_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.onboarding_file_mappings m WHERE m.id = NEW.mapping_id AND m.operation_id = NEW.operation_id) THEN
    RAISE EXCEPTION 'onboarding-draft-operation' USING ERRCODE = '42501';
  END IF;
  IF NEW.import_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.onboarding_draft_imports i WHERE i.id = NEW.import_id AND i.operation_id = NEW.operation_id) THEN
    RAISE EXCEPTION 'onboarding-draft-operation' USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.onboarding_drafts_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.onboarding_draft_imports_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.onboarding_draft_rows_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS onboarding_drafts_guard ON public.onboarding_drafts;
CREATE TRIGGER onboarding_drafts_guard BEFORE INSERT OR UPDATE ON public.onboarding_drafts
  FOR EACH ROW EXECUTE FUNCTION public.onboarding_drafts_guard();
DROP TRIGGER IF EXISTS onboarding_draft_imports_guard ON public.onboarding_draft_imports;
CREATE TRIGGER onboarding_draft_imports_guard BEFORE INSERT OR UPDATE ON public.onboarding_draft_imports
  FOR EACH ROW EXECUTE FUNCTION public.onboarding_draft_imports_guard();
DROP TRIGGER IF EXISTS onboarding_draft_rows_guard ON public.onboarding_draft_rows;
CREATE TRIGGER onboarding_draft_rows_guard BEFORE INSERT OR UPDATE ON public.onboarding_draft_rows
  FOR EACH ROW EXECUTE FUNCTION public.onboarding_draft_rows_guard();

-- 5. onboarding_files: PDF parent rows for D3c (Phase 2 brief §16), folded in here so D3c needs
-- no migration. A pdf row holds no object; its pages are pdf_page rows with parent_id and page.
ALTER TABLE public.onboarding_files DROP CONSTRAINT IF EXISTS onboarding_files_kind_check;
ALTER TABLE public.onboarding_files ADD CONSTRAINT onboarding_files_kind_check
  CHECK (kind IN ('spreadsheet','photo','pdf','pdf_page'));
ALTER TABLE public.onboarding_files ADD COLUMN IF NOT EXISTS page_count integer
  CHECK (page_count IS NULL OR page_count BETWEEN 1 AND 50);
ALTER TABLE public.onboarding_files DROP CONSTRAINT IF EXISTS onboarding_files_pdf_page_shape;
ALTER TABLE public.onboarding_files ADD CONSTRAINT onboarding_files_pdf_page_shape
  CHECK (kind <> 'pdf_page' OR (parent_id IS NOT NULL AND page IS NOT NULL));

-- 6. RLS: owner only, never a bot, plus the restrictive onboarding-live policy (AGENTS.md rule 6d).
ALTER TABLE public.onboarding_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_draft_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.onboarding_draft_rows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.onboarding_drafts, public.onboarding_draft_imports, public.onboarding_draft_rows FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.onboarding_drafts, public.onboarding_draft_imports, public.onboarding_draft_rows TO authenticated;

DO $own$
DECLARE
  t text;
  c text;
BEGIN
  FOREACH t IN ARRAY ARRAY['onboarding_drafts','onboarding_draft_imports','onboarding_draft_rows'] LOOP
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
    EXECUTE format('DROP POLICY IF EXISTS connector_onboarding_live ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY connector_onboarding_live ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING (NOT (SELECT public.is_bot()) OR (SELECT public.connector_session_live())) '
      'WITH CHECK (NOT (SELECT public.is_bot()) OR (SELECT public.connector_session_live()))', t);
  END LOOP;
END
$own$;

-- 7. Stamp.
UPDATE public.operations SET schema_version = 68 WHERE schema_version < 68;

COMMIT;
