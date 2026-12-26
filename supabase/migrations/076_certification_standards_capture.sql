-- Migration 076: Certification standards (OPT, AGA, NOP) — Phase 2 PR 2A additive capture columns
-- and owner/admin-only animal disqualification guard (Tim card t2703s10705, Dec 26 2026).
-- Brief: session_briefs/CERTIFICATION_STANDARDS_PR2A_2026-12-26.md.
-- FILE ONLY until Tim's apply card with a verified pre-076 backup.
-- Additive only. No backfill. No table added (connector_gate policy count unchanged).
-- Held: HELD_SCHEMA_VERSIONS = [76], RELEASED_SCHEMA_VERSION = 75 until the schema-76 release PR.

BEGIN;

-- ============================================================================
-- 1. operations: per-operation certification standards (D2)
-- ============================================================================
ALTER TABLE public.operations
  ADD COLUMN IF NOT EXISTS certification_standards text[] NOT NULL DEFAULT '{}';

ALTER TABLE public.operations
  DROP CONSTRAINT IF EXISTS operations_certification_standards_check;
ALTER TABLE public.operations
  ADD CONSTRAINT operations_certification_standards_check
  CHECK (
    certification_standards <@ ARRAY['aga','nop','opt']::text[]
    AND array_position(certification_standards, NULL) IS NULL
  );

COMMENT ON COLUMN public.operations.certification_standards IS
  'Phase 2 PR 2A (D2, Tim card t2703s10705): certification standards targeted by this operation (subset of aga, nop, opt). Empty = neutral metrics only.';

-- ============================================================================
-- 2. batches: purchased hay / forage supplier attestations (D3)
-- ============================================================================
ALTER TABLE public.batches
  ADD COLUMN IF NOT EXISTS forage_crop_stage text NULL,
  ADD COLUMN IF NOT EXISTS grain_free_attested boolean NULL,
  ADD COLUMN IF NOT EXISTS organic_certified boolean NULL,
  ADD COLUMN IF NOT EXISTS organic_certificate_ref text NULL,
  ADD COLUMN IF NOT EXISTS supplier_attestation_ref text NULL;

ALTER TABLE public.batches
  DROP CONSTRAINT IF EXISTS batches_forage_crop_stage_check,
  DROP CONSTRAINT IF EXISTS batches_organic_certificate_ref_check,
  DROP CONSTRAINT IF EXISTS batches_supplier_attestation_ref_check;

ALTER TABLE public.batches
  ADD CONSTRAINT batches_forage_crop_stage_check
    CHECK (forage_crop_stage IS NULL OR forage_crop_stage IN (
      'vegetative','boot','late_boot','headed_pre_dough','dough_or_later','mature','not_applicable','unknown'
    )),
  ADD CONSTRAINT batches_organic_certificate_ref_check
    CHECK (organic_certificate_ref IS NULL OR (length(btrim(organic_certificate_ref)) > 0 AND char_length(organic_certificate_ref) <= 120)),
  ADD CONSTRAINT batches_supplier_attestation_ref_check
    CHECK (supplier_attestation_ref IS NULL OR (length(btrim(supplier_attestation_ref)) > 0 AND char_length(supplier_attestation_ref) <= 120));

COMMENT ON COLUMN public.batches.forage_crop_stage IS
  'Phase 2 PR 2A: supplier-attested forage crop stage at cutting (OPT late_boot; AGA headed_pre_dough). NULL = not recorded.';
COMMENT ON COLUMN public.batches.grain_free_attested IS
  'Phase 2 PR 2A: supplier attests batch is grain-free forage (OPT §V.E.1, AGA §3.3.6). Three-state: NULL = not recorded.';
COMMENT ON COLUMN public.batches.organic_certified IS
  'Phase 2 PR 2A: supplier attests batch is certified organic (NOP §205.237(a), OPT). Three-state: NULL = not recorded.';
COMMENT ON COLUMN public.batches.organic_certificate_ref IS
  'Phase 2 PR 2A (D3): organic certificate number or certifier reference text (1..120 trimmed chars). File uploads arrive in PR 2B.';
COMMENT ON COLUMN public.batches.supplier_attestation_ref IS
  'Phase 2 PR 2A (D3): supplier attestation / affidavit / tear-tag / receipt reference text (1..120 trimmed chars). File uploads arrive in PR 2B.';

-- ============================================================================
-- 3. animals: origin, AGA Appendix D affidavit, exit trace, disqualification
-- ============================================================================
ALTER TABLE public.animals
  ADD COLUMN IF NOT EXISTS origin_type text NULL,
  ADD COLUMN IF NOT EXISTS born_raised_usa boolean NULL,
  ADD COLUMN IF NOT EXISTS source_farm text NULL,
  ADD COLUMN IF NOT EXISTS source_program_status text NULL,
  ADD COLUMN IF NOT EXISTS acquired_date date NULL,
  ADD COLUMN IF NOT EXISTS aga_affidavit_received boolean NULL,
  ADD COLUMN IF NOT EXISTS aga_affidavit_ref text NULL,
  ADD COLUMN IF NOT EXISTS exit_type text NULL,
  ADD COLUMN IF NOT EXISTS exit_destination text NULL,
  ADD COLUMN IF NOT EXISTS disqualified_standards text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS disqualified_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS disqualification_reason text NULL,
  ADD COLUMN IF NOT EXISTS certifier_notified_at timestamptz NULL;

ALTER TABLE public.animals
  DROP CONSTRAINT IF EXISTS animals_origin_type_check,
  DROP CONSTRAINT IF EXISTS animals_source_program_status_check,
  DROP CONSTRAINT IF EXISTS animals_exit_type_check,
  DROP CONSTRAINT IF EXISTS animals_source_farm_check,
  DROP CONSTRAINT IF EXISTS animals_aga_affidavit_ref_check,
  DROP CONSTRAINT IF EXISTS animals_exit_destination_check,
  DROP CONSTRAINT IF EXISTS animals_disqualified_standards_check,
  DROP CONSTRAINT IF EXISTS animals_disqualification_reason_check;

ALTER TABLE public.animals
  ADD CONSTRAINT animals_origin_type_check
    CHECK (origin_type IS NULL OR origin_type IN ('born_on_farm','purchased','unknown')),
  ADD CONSTRAINT animals_source_program_status_check
    CHECK (source_program_status IS NULL OR source_program_status IN (
      'aga_certified','aga_stocker','nop_certified','opt_certified','none','unknown'
    )),
  ADD CONSTRAINT animals_exit_type_check
    CHECK (exit_type IS NULL OR exit_type IN ('sold','harvested','died','other')),
  ADD CONSTRAINT animals_source_farm_check
    CHECK (source_farm IS NULL OR (length(btrim(source_farm)) > 0 AND char_length(source_farm) <= 120)),
  ADD CONSTRAINT animals_aga_affidavit_ref_check
    CHECK (aga_affidavit_ref IS NULL OR (length(btrim(aga_affidavit_ref)) > 0 AND char_length(aga_affidavit_ref) <= 120)),
  ADD CONSTRAINT animals_exit_destination_check
    CHECK (exit_destination IS NULL OR (length(btrim(exit_destination)) > 0 AND char_length(exit_destination) <= 120)),
  ADD CONSTRAINT animals_disqualified_standards_check
    CHECK (
      disqualified_standards <@ ARRAY['aga','nop','opt']::text[]
      AND array_position(disqualified_standards, NULL) IS NULL
    ),
  ADD CONSTRAINT animals_disqualification_reason_check
    CHECK (disqualification_reason IS NULL OR (length(btrim(disqualification_reason)) > 0 AND char_length(disqualification_reason) <= 500));

COMMENT ON COLUMN public.animals.origin_type IS
  'Phase 2 PR 2A: animal/lot origin (born_on_farm, purchased, unknown). NULL = not recorded; never auto-inferred.';
COMMENT ON COLUMN public.animals.born_raised_usa IS
  'Phase 2 PR 2A: AGA §3.7.1 born and raised in the USA attestation. Three-state: NULL = not recorded.';
COMMENT ON COLUMN public.animals.source_farm IS
  'Phase 2 PR 2A: source farm/ranch name for purchased animal/lot (1..120 trimmed chars).';
COMMENT ON COLUMN public.animals.source_program_status IS
  'Phase 2 PR 2A: certification status of source farm/animal at acquisition.';
COMMENT ON COLUMN public.animals.acquired_date IS
  'Phase 2 PR 2A: purchase or arrival date for purchased animal/lot.';
COMMENT ON COLUMN public.animals.aga_affidavit_received IS
  'Phase 2 PR 2A: AGA Appendix D supplier affidavit received. Three-state: NULL = not recorded.';
COMMENT ON COLUMN public.animals.aga_affidavit_ref IS
  'Phase 2 PR 2A (D3): AGA Appendix D affidavit reference text (1..120 trimmed chars). File uploads arrive in PR 2B.';
COMMENT ON COLUMN public.animals.exit_type IS
  'Phase 2 PR 2A: exit classification (sold, harvested, died, other). Exit date reuses existing animals.cull_date.';
COMMENT ON COLUMN public.animals.exit_destination IS
  'Phase 2 PR 2A: buyer, processor, or exit destination for birth-to-harvest trace (1..120 trimmed chars).';
COMMENT ON COLUMN public.animals.disqualified_standards IS
  'Phase 2 PR 2A (D5): standards from which this animal/lot is disqualified (subset of aga, nop, opt). Owner/admin only.';
COMMENT ON COLUMN public.animals.disqualified_at IS
  'Phase 2 PR 2A (D5): timestamp when animal/lot was disqualified. Owner/admin only.';
COMMENT ON COLUMN public.animals.disqualification_reason IS
  'Phase 2 PR 2A (D5): reason/notes for disqualification (1..500 trimmed chars). Owner/admin only.';
COMMENT ON COLUMN public.animals.certifier_notified_at IS
  'Phase 2 PR 2A (D5): timestamp certifier was notified (OPT §V.E.3.b 10-calendar-day notice). Owner/admin only.';

-- ============================================================================
-- 4. D5 Postgres guard: owner/admin-only animal disqualification changes
-- ============================================================================
-- Matches 061_connector_share_member_names.sql conventions: plain plpgsql (not SECURITY DEFINER),
-- SET search_path = public, pg_temp, calling 056 SECURITY DEFINER helper public.is_operation_admin()
-- and 060 helper public.is_bot(). Normal member inserts/updates that do not set or modify the 4
-- disqualification columns pass untouched.
CREATE OR REPLACE FUNCTION public.guard_animals_disqualification()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Allow service_role, postgres, table owner, migrations, and restores (auth.uid() IS NULL).
  IF current_user NOT IN ('authenticated', 'anon') OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF COALESCE(cardinality(NEW.disqualified_standards), 0) = 0
       AND NEW.disqualified_at IS NULL
       AND NEW.disqualification_reason IS NULL
       AND NEW.certifier_notified_at IS NULL THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.disqualified_standards IS NOT DISTINCT FROM OLD.disqualified_standards
       AND NEW.disqualified_at IS NOT DISTINCT FROM OLD.disqualified_at
       AND NEW.disqualification_reason IS NOT DISTINCT FROM OLD.disqualification_reason
       AND NEW.certifier_notified_at IS NOT DISTINCT FROM OLD.certifier_notified_at THEN
      RETURN NEW;
    END IF;
  END IF;

  IF public.is_bot() THEN
    RAISE EXCEPTION 'animals: a connected assistant cannot change program disqualification fields'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_operation_admin(NEW.operation_id) THEN
    RAISE EXCEPTION 'animals: only operation owners and admins can change program disqualification fields'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS animals_disqualification_guard ON public.animals;
CREATE TRIGGER animals_disqualification_guard
  BEFORE INSERT OR UPDATE ON public.animals
  FOR EACH ROW EXECUTE FUNCTION public.guard_animals_disqualification();

REVOKE ALL ON FUNCTION public.guard_animals_disqualification() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 5. animal_treatments: treatment classification and antibiotic receipt ref
-- ============================================================================
ALTER TABLE public.animal_treatments
  ADD COLUMN IF NOT EXISTS treatment_class text NULL,
  ADD COLUMN IF NOT EXISTS receipt_ref text NULL;

ALTER TABLE public.animal_treatments
  DROP CONSTRAINT IF EXISTS animal_treatments_treatment_class_check,
  DROP CONSTRAINT IF EXISTS animal_treatments_receipt_ref_check;

ALTER TABLE public.animal_treatments
  ADD CONSTRAINT animal_treatments_treatment_class_check
    CHECK (treatment_class IS NULL OR treatment_class IN (
      'antibiotic','hormone','synthetic_parasiticide','vaccine','mineral_supplement','other'
    )),
  ADD CONSTRAINT animal_treatments_receipt_ref_check
    CHECK (receipt_ref IS NULL OR (length(btrim(receipt_ref)) > 0 AND char_length(receipt_ref) <= 120));

COMMENT ON COLUMN public.animal_treatments.treatment_class IS
  'Phase 2 PR 2A: per-treatment substance class (antibiotic, hormone, synthetic_parasiticide, vaccine, mineral_supplement, other). NULL = unclassified.';
COMMENT ON COLUMN public.animal_treatments.receipt_ref IS
  'Phase 2 PR 2A (D3): receipt or invoice reference (AGA §3.5.13; 1..120 trimmed chars). File uploads arrive in PR 2B.';

-- ============================================================================
-- 6. event_paddock_windows: off-pasture / confinement reason and note
-- ============================================================================
ALTER TABLE public.event_paddock_windows
  ADD COLUMN IF NOT EXISTS confinement_reason text NULL,
  ADD COLUMN IF NOT EXISTS confinement_note text NULL;

ALTER TABLE public.event_paddock_windows
  DROP CONSTRAINT IF EXISTS event_paddock_windows_confinement_reason_check,
  DROP CONSTRAINT IF EXISTS event_paddock_windows_confinement_note_check;

ALTER TABLE public.event_paddock_windows
  ADD CONSTRAINT event_paddock_windows_confinement_reason_check
    CHECK (confinement_reason IS NULL OR confinement_reason IN (
      'inclement_weather','health_safety','birthing_weaning','shearing_sorting_handling',
      'pasture_protection','breeding','night_confinement','other'
    )),
  ADD CONSTRAINT event_paddock_windows_confinement_note_check
    CHECK (confinement_note IS NULL OR (length(btrim(confinement_note)) > 0 AND char_length(confinement_note) <= 500));

COMMENT ON COLUMN public.event_paddock_windows.confinement_reason IS
  'Phase 2 PR 2A: optional reason animals are off pasture (applies to no_pasture windows and confinement-location windows). NULL = not recorded.';
COMMENT ON COLUMN public.event_paddock_windows.confinement_note IS
  'Phase 2 PR 2A: optional detail note for off-pasture / confinement reason (1..500 trimmed chars).';

-- ============================================================================
-- 7. D8 retention: archive instead of hard delete (Tim card t2706s10714)
-- ============================================================================
-- batches already has archived boolean (004) with Archive / Restore UI; no new column.
-- animals.active = false means culled, a real lifecycle state, so archive gets its own column.
ALTER TABLE public.animals
  ADD COLUMN IF NOT EXISTS archived_at timestamptz NULL;
ALTER TABLE public.animal_treatments
  ADD COLUMN IF NOT EXISTS archived_at timestamptz NULL;

COMMENT ON COLUMN public.animals.archived_at IS
  'Phase 2 PR 2A (D8, Tim card t2706s10714): set when an animal/lot is archived instead of deleted. NULL = not archived. Separate from active = false (culled).';
COMMENT ON COLUMN public.animal_treatments.archived_at IS
  'Phase 2 PR 2A (D8, Tim card t2706s10714): set when a treatment record is archived instead of deleted. NULL = not archived.';

-- Refuses hard deletes by signed-in users (and anon) so certification records are kept.
-- Allowed through: service_role, postgres, table owner (migrations, restores, demo-clone),
-- and the signed-in user's wholesale backup restore, which runs inside the
-- assistant_restore_prepare fence (040) and replaces the operation from its backup.
-- SECURITY DEFINER only so the guard can read assistant_restore_fences, which
-- authenticated cannot read (040: REVOKE ALL ... FROM anon, authenticated).
CREATE OR REPLACE FUNCTION public.guard_certification_record_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF COALESCE(NULLIF(current_setting('role', true), 'none'), session_user) NOT IN ('authenticated', 'anon') THEN
    RETURN OLD;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.assistant_restore_fences f
    WHERE f.operation_id = OLD.operation_id
  ) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '%: certification records are archived, not deleted (5-year retention)', TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS batches_certification_retention_guard ON public.batches;
CREATE TRIGGER batches_certification_retention_guard
  BEFORE DELETE ON public.batches
  FOR EACH ROW EXECUTE FUNCTION public.guard_certification_record_delete();

DROP TRIGGER IF EXISTS animals_certification_retention_guard ON public.animals;
CREATE TRIGGER animals_certification_retention_guard
  BEFORE DELETE ON public.animals
  FOR EACH ROW EXECUTE FUNCTION public.guard_certification_record_delete();

DROP TRIGGER IF EXISTS animal_treatments_certification_retention_guard ON public.animal_treatments;
CREATE TRIGGER animal_treatments_certification_retention_guard
  BEFORE DELETE ON public.animal_treatments
  FOR EACH ROW EXECUTE FUNCTION public.guard_certification_record_delete();

REVOKE ALL ON FUNCTION public.guard_certification_record_delete() FROM PUBLIC, anon, authenticated;

-- TRUNCATE skips row triggers; signed-in users never truncate these tables.
REVOKE TRUNCATE ON TABLE public.batches, public.animals, public.animal_treatments FROM anon, authenticated;

-- ============================================================================
-- 8. Stamp operation schema_version to 76
-- ============================================================================
UPDATE public.operations SET schema_version = 76 WHERE schema_version < 76;

COMMIT;
