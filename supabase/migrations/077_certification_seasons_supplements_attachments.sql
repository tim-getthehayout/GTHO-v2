-- Migration 077: Certification standards — Phase 2 PR 2B: declared grazing seasons,
-- supplement & mineral log, certification attachments + private bucket (Tim cards
-- t2703s10705 D1–D7 and t2706s10714 D8, Dec 26 2026).
-- Brief: session_briefs/CERTIFICATION_STANDARDS_PR2B_2026-12-26.md.
-- FILE ONLY until Tim's apply card with a verified pre-077 backup.
-- Adds 3 tables (each gets connector_gate, so the restrictive connector_gate count rises by 3)
-- and 1 private storage bucket. No backfill. No change to 076 objects.
-- Held: HELD_SCHEMA_VERSIONS = [77], RELEASED_SCHEMA_VERSION = 76 until the schema-77 release PR.

BEGIN;

-- ============================================================================
-- 1. grazing_seasons (D2: per operation; owner/admin writes)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.grazing_seasons (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id  uuid NOT NULL REFERENCES public.operations(id),
  season_year   integer NOT NULL,
  start_date    date NOT NULL,
  end_date      date NOT NULL,
  notes         text NULL,
  archived_at   timestamptz NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT grazing_seasons_season_year_ck CHECK (season_year BETWEEN 2000 AND 2100),
  CONSTRAINT grazing_seasons_dates_ck CHECK (end_date >= start_date),
  CONSTRAINT grazing_seasons_notes_ck
    CHECK (notes IS NULL OR (length(btrim(notes)) > 0 AND char_length(notes) <= 500))
);
CREATE INDEX IF NOT EXISTS idx_grazing_seasons_op_year
  ON public.grazing_seasons (operation_id, season_year);
-- Several rows per year are allowed (a grazing season "may or may not be continuous").
-- No overlap exclusion; the UI warns (icon + text) and still saves.
COMMENT ON TABLE public.grazing_seasons IS
  'Phase 2 PR 2B (D2): declared grazing season ranges per operation for certification. Distinct from farm_settings.season_* (reporting farm season). Owner/admin writes; archived_at = archived (D8).';

-- ============================================================================
-- 2. supplement_logs (AGA §3.3.10: type, timing, amount per animal or group)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.supplement_logs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id     uuid NOT NULL REFERENCES public.operations(id),
  fed_on           date NOT NULL,
  fed_time         text NULL,
  animal_id        uuid NULL REFERENCES public.animals(id),
  group_id         uuid NULL REFERENCES public.groups(id),
  batch_id         uuid NULL REFERENCES public.batches(id),
  supplement_name  text NOT NULL,
  supplement_kind  text NULL,
  amount           numeric NOT NULL,
  unit             text NOT NULL,
  head_count       integer NULL,
  receipt_ref      text NULL,
  notes            text NULL,
  archived_at      timestamptz NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT supplement_logs_target_ck CHECK (animal_id IS NOT NULL OR group_id IS NOT NULL),
  CONSTRAINT supplement_logs_fed_time_ck
    CHECK (fed_time IS NULL OR fed_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  CONSTRAINT supplement_logs_name_ck
    CHECK (length(btrim(supplement_name)) > 0 AND char_length(supplement_name) <= 120),
  CONSTRAINT supplement_logs_kind_ck
    CHECK (supplement_kind IS NULL OR supplement_kind IN (
      'energy_supplement','alfalfa_meal_pellets','sprouted_fodder','manufactured_feed_cubes_pellets',
      'molasses','mineral_vitamin','other'
    )),
  CONSTRAINT supplement_logs_amount_ck CHECK (amount > 0),
  CONSTRAINT supplement_logs_unit_ck CHECK (unit IN ('kg','lb','g','oz','bale','sq bale','ton','bag')),
  CONSTRAINT supplement_logs_head_count_ck CHECK (head_count IS NULL OR head_count > 0),
  CONSTRAINT supplement_logs_receipt_ref_ck
    CHECK (receipt_ref IS NULL OR (length(btrim(receipt_ref)) > 0 AND char_length(receipt_ref) <= 120)),
  CONSTRAINT supplement_logs_notes_ck
    CHECK (notes IS NULL OR (length(btrim(notes)) > 0 AND char_length(notes) <= 500))
);
CREATE INDEX IF NOT EXISTS idx_supplement_logs_op_fed_on ON public.supplement_logs (operation_id, fed_on);
CREATE INDEX IF NOT EXISTS idx_supplement_logs_animal ON public.supplement_logs (animal_id) WHERE animal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_supplement_logs_group ON public.supplement_logs (group_id) WHERE group_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_supplement_logs_batch ON public.supplement_logs (batch_id) WHERE batch_id IS NOT NULL;
COMMENT ON TABLE public.supplement_logs IS
  'Phase 2 PR 2B: supplement and mineral feedings per animal and/or group. Record only: never changes batch inventory, feed allocation, or intake math. archived_at = archived (D8).';

-- ============================================================================
-- 3. certification_attachments (D3: private file uploads; metadata synced)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.certification_attachments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id  uuid NOT NULL REFERENCES public.operations(id),
  subject_type  text NOT NULL,
  subject_id    uuid NOT NULL,
  kind          text NOT NULL,
  label         text NULL,
  file_name     text NOT NULL,
  storage_path  text NOT NULL,
  mime_type     text NOT NULL,
  byte_size     integer NOT NULL,
  uploaded_by   uuid NULL DEFAULT auth.uid(),
  archived_at   timestamptz NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT certification_attachments_subject_type_ck CHECK (subject_type IN (
    'operation','batch','animal','treatment','supplement_log','grazing_season'
  )),
  CONSTRAINT certification_attachments_kind_ck CHECK (kind IN (
    'organic_certificate','supplier_attestation','aga_appendix_d','antibiotic_receipt',
    'tear_tag','pasture_plan','other'
  )),
  CONSTRAINT certification_attachments_label_ck
    CHECK (label IS NULL OR (length(btrim(label)) > 0 AND char_length(label) <= 120)),
  CONSTRAINT certification_attachments_file_name_ck
    CHECK (file_name ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$'),
  CONSTRAINT certification_attachments_storage_path_ck
    CHECK (storage_path = operation_id::text || '/' || id::text || '/' || file_name),
  CONSTRAINT certification_attachments_storage_path_uq UNIQUE (storage_path),
  CONSTRAINT certification_attachments_mime_ck CHECK (mime_type IN (
    'application/pdf','image/jpeg','image/png','image/webp','image/heic','image/heif'
  )),
  CONSTRAINT certification_attachments_byte_size_ck CHECK (byte_size > 0 AND byte_size <= 10485760)
);
CREATE INDEX IF NOT EXISTS idx_certification_attachments_subject
  ON public.certification_attachments (operation_id, subject_type, subject_id);
COMMENT ON TABLE public.certification_attachments IS
  'Phase 2 PR 2B (D3): metadata for private certification files in bucket certification-attachments, path <operation_id>/<attachment_id>/<file_name>. archived_at = archived (D8); the stored object is always kept.';

-- Subject must exist in the same operation. Polymorphic subject_id cannot be a foreign key.
-- SECURITY DEFINER so the check sees the subject row regardless of the caller's RLS view.
CREATE OR REPLACE FUNCTION public.guard_certification_attachment_subject()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  ok boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.operation_id IS DISTINCT FROM OLD.operation_id
       OR NEW.subject_type IS DISTINCT FROM OLD.subject_type
       OR NEW.subject_id IS DISTINCT FROM OLD.subject_id
       OR NEW.file_name IS DISTINCT FROM OLD.file_name
       OR NEW.storage_path IS DISTINCT FROM OLD.storage_path
       OR NEW.mime_type IS DISTINCT FROM OLD.mime_type
       OR NEW.byte_size IS DISTINCT FROM OLD.byte_size
       OR NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'certification_attachments: file, subject and upload facts are immutable; archive and attach a new file instead'
        USING ERRCODE = '42501';
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  CASE NEW.subject_type
    WHEN 'operation' THEN ok := NEW.subject_id = NEW.operation_id;
    WHEN 'batch' THEN ok := EXISTS (SELECT 1 FROM public.batches b WHERE b.id = NEW.subject_id AND b.operation_id = NEW.operation_id);
    WHEN 'animal' THEN ok := EXISTS (SELECT 1 FROM public.animals a WHERE a.id = NEW.subject_id AND a.operation_id = NEW.operation_id);
    WHEN 'treatment' THEN ok := EXISTS (SELECT 1 FROM public.animal_treatments t WHERE t.id = NEW.subject_id AND t.operation_id = NEW.operation_id);
    WHEN 'supplement_log' THEN ok := EXISTS (SELECT 1 FROM public.supplement_logs s WHERE s.id = NEW.subject_id AND s.operation_id = NEW.operation_id);
    WHEN 'grazing_season' THEN ok := EXISTS (SELECT 1 FROM public.grazing_seasons g WHERE g.id = NEW.subject_id AND g.operation_id = NEW.operation_id);
    ELSE ok := false;
  END CASE;
  IF NOT ok THEN
    RAISE EXCEPTION 'certification_attachments: subject not found in this operation'
      USING ERRCODE = '23503';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_certification_attachment_subject() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS certification_attachments_subject_guard ON public.certification_attachments;
CREATE TRIGGER certification_attachments_subject_guard
  BEFORE INSERT OR UPDATE ON public.certification_attachments
  FOR EACH ROW EXECUTE FUNCTION public.guard_certification_attachment_subject();

-- Same-operation checks for supplement_logs references, and updated_at stamping on all three tables.
CREATE OR REPLACE FUNCTION public.guard_supplement_log_refs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.animal_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.animals a WHERE a.id = NEW.animal_id AND a.operation_id = NEW.operation_id) THEN
    RAISE EXCEPTION 'supplement_logs: animal not found in this operation' USING ERRCODE = '23503';
  END IF;
  IF NEW.group_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.groups g WHERE g.id = NEW.group_id AND g.operation_id = NEW.operation_id) THEN
    RAISE EXCEPTION 'supplement_logs: group not found in this operation' USING ERRCODE = '23503';
  END IF;
  IF NEW.batch_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.batches b WHERE b.id = NEW.batch_id AND b.operation_id = NEW.operation_id) THEN
    RAISE EXCEPTION 'supplement_logs: batch not found in this operation' USING ERRCODE = '23503';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_supplement_log_refs() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS supplement_logs_refs_guard ON public.supplement_logs;
CREATE TRIGGER supplement_logs_refs_guard
  BEFORE INSERT OR UPDATE ON public.supplement_logs
  FOR EACH ROW EXECUTE FUNCTION public.guard_supplement_log_refs();

CREATE OR REPLACE FUNCTION public.stamp_certification_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.stamp_certification_updated_at() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS grazing_seasons_updated_at ON public.grazing_seasons;
CREATE TRIGGER grazing_seasons_updated_at
  BEFORE UPDATE ON public.grazing_seasons
  FOR EACH ROW EXECUTE FUNCTION public.stamp_certification_updated_at();

-- ============================================================================
-- 4. RLS (063 pattern) + grants
-- ============================================================================
ALTER TABLE public.grazing_seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplement_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.certification_attachments ENABLE ROW LEVEL SECURITY;

-- grazing_seasons: members read; owner/admin write (D2, same rule as operations.certification_standards).
DROP POLICY IF EXISTS grazing_seasons_select ON public.grazing_seasons;
CREATE POLICY grazing_seasons_select ON public.grazing_seasons FOR SELECT TO authenticated
  USING (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL));
DROP POLICY IF EXISTS grazing_seasons_insert ON public.grazing_seasons;
CREATE POLICY grazing_seasons_insert ON public.grazing_seasons FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_admin(operation_id));
DROP POLICY IF EXISTS grazing_seasons_update ON public.grazing_seasons;
CREATE POLICY grazing_seasons_update ON public.grazing_seasons FOR UPDATE TO authenticated
  USING (public.is_operation_admin(operation_id))
  WITH CHECK (public.is_operation_admin(operation_id));
DROP POLICY IF EXISTS grazing_seasons_delete ON public.grazing_seasons;
CREATE POLICY grazing_seasons_delete ON public.grazing_seasons FOR DELETE TO authenticated
  USING (public.is_operation_admin(operation_id));

-- supplement_logs and certification_attachments: any accepted member reads and writes.
DO $member$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['supplement_logs','certification_attachments'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated '
      'USING (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL))', t || '_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated '
      'WITH CHECK (public.is_operation_member(operation_id))', t || '_insert', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated '
      'USING (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL)) '
      'WITH CHECK (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL))', t || '_update', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_delete', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated '
      'USING (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL))', t || '_delete', t);
  END LOOP;
END
$member$;

-- DELETE policies exist only so the signed-in user's fenced backup restore can replace rows.
-- Outside that fence the D8 retention guard (section 5) refuses every signed-in DELETE.

DO $gate$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['grazing_seasons','supplement_logs','certification_attachments'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS connector_gate ON public.%I', t);
    EXECUTE format('CREATE POLICY connector_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING (NOT (SELECT public.is_bot()) OR (SELECT public.connector_gate_open())) '
      'WITH CHECK (NOT (SELECT public.is_bot()) OR (SELECT public.connector_gate_open()))', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', t);

    -- #437 PR C look-only trio, only when connector_can_save() exists (064), as in 063.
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

-- ============================================================================
-- 5. D8 retention: archive instead of hard delete (reuses the 076 guard function)
-- ============================================================================
-- public.guard_certification_record_delete() (076) is reused unchanged: it lets through
-- service_role / postgres / table owner and a signed-in restore inside the
-- assistant_restore_prepare fence, and refuses every other signed-in or anon DELETE with 42501.
DROP TRIGGER IF EXISTS grazing_seasons_certification_retention_guard ON public.grazing_seasons;
CREATE TRIGGER grazing_seasons_certification_retention_guard
  BEFORE DELETE ON public.grazing_seasons
  FOR EACH ROW EXECUTE FUNCTION public.guard_certification_record_delete();

DROP TRIGGER IF EXISTS supplement_logs_certification_retention_guard ON public.supplement_logs;
CREATE TRIGGER supplement_logs_certification_retention_guard
  BEFORE DELETE ON public.supplement_logs
  FOR EACH ROW EXECUTE FUNCTION public.guard_certification_record_delete();

DROP TRIGGER IF EXISTS certification_attachments_certification_retention_guard ON public.certification_attachments;
CREATE TRIGGER certification_attachments_certification_retention_guard
  BEFORE DELETE ON public.certification_attachments
  FOR EACH ROW EXECUTE FUNCTION public.guard_certification_record_delete();

REVOKE TRUNCATE ON TABLE public.grazing_seasons, public.supplement_logs, public.certification_attachments FROM anon, authenticated;

-- ============================================================================
-- 6. Private bucket certification-attachments (D3), modeled on 067
-- ============================================================================
-- Path: <operation_id>/<attachment_id>/<file_name>. Accepted members may read and upload.
-- Objects are immutable: NO UPDATE policy. NO DELETE policy for anyone signed in (D8):
-- archiving sets certification_attachments.archived_at and keeps the object.
DO $bucket$ BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('certification-attachments', 'certification-attachments', false, 10485760,
            ARRAY['application/pdf','image/jpeg','image/png','image/webp','image/heic','image/heif'])
    ON CONFLICT (id) DO UPDATE SET public = false,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;
  IF to_regclass('storage.objects') IS NOT NULL THEN
    DROP POLICY IF EXISTS certification_attachments_member_select ON storage.objects;
    DROP POLICY IF EXISTS certification_attachments_member_insert ON storage.objects;
    DROP POLICY IF EXISTS certification_attachments_member_update ON storage.objects;
    DROP POLICY IF EXISTS certification_attachments_member_delete ON storage.objects;
    CREATE POLICY certification_attachments_member_select ON storage.objects FOR SELECT TO authenticated
      USING (bucket_id = 'certification-attachments'
             AND name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9][A-Za-z0-9._-]{0,119}$'
             AND public.is_operation_member(((storage.foldername(name))[1])::uuid)
             AND NOT (SELECT public.is_bot()));
    CREATE POLICY certification_attachments_member_insert ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'certification-attachments'
             AND name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9][A-Za-z0-9._-]{0,119}$'
             AND public.is_operation_member(((storage.foldername(name))[1])::uuid)
             AND NOT (SELECT public.is_bot()));
    -- Deliberately no UPDATE and no DELETE policy on this bucket.
  END IF;
END
$bucket$;

-- ============================================================================
-- 7. Stamp operation schema_version to 77
-- ============================================================================
UPDATE public.operations SET schema_version = 77 WHERE schema_version < 77;

COMMIT;
