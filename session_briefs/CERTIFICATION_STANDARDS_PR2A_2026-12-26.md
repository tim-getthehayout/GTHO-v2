# Certification standards, Phase 2 — PR 2A: additive schema (held 076), capture UI, and Reports Hub columns (LOCKED)

**Status:** LOCKED (Saturday, Dec 26, 2026, ET). Ready for GTHO Build once Phase 1 (`feat/reports-hub-cert-phase1`) merges to `main` (one active branch per stream).
**Source ruling:** Tim Joseph, card `t2703s10705` (Saturday, Dec 26, 2026, 11:44 AM ET), relayed by Orchestrator (`ask-a5m6qa`), building on card `t2702s10696` (Dec 26, 2026, 11:10 AM ET, `ask-ru26og`). **D8 updated** by Tim on card `t2706s10714` (Saturday, Dec 26, 2026, 12:11 PM ET), relayed by Orchestrator (`ask-dfulkb`): deletes of certification-relevant records (batches, animals, treatments) become archiving (§1.3, §4.6).
**Companion docs:**
- `/workspace/gtho-briefs/CERTIFICATION_STANDARDS_GAP_MAP_2026-12-26.md`
- `/workspace/gtho-briefs/CERTIFICATION_STANDARDS_PHASE2_PLAN_2026-12-26.md`
- `/workspace/gtho-briefs/REPORTS_HUB_CERT_PHASE1_2026-12-26.md`
- `/workspace/gtho-briefs/MIGRATION_075_SUPPLIER_NAMES_LOCKED_2026-12-23.md` (held-migration & release pattern)

**Baseline inspected (read-only):** `main` @ `90315bffadd1a1b378f0269276aba090778216b5` (PR #813, stamp `b2026-12-26.1502-90315bf`). Released schema `75` (`RELEASED_SCHEMA_VERSION = 75`, `HELD_SCHEMA_VERSIONS = []` in `src/data/schema-release.js`), connector `TOOL_VERSION = '16'` (`src/features/connector/server/config.js:21`).
**Branch & base sequencing:**
- **Branch:** `feat/cert-standards-pr2a`
- **Base:** `main` **after** Phase 1 (`feat/reports-hub-cert-phase1`) merges. Do not branch off an unmerged Phase 1 branch or open a parallel PR on the same Reports Hub stream.
**PR docs block (required by `AGENTS.md`):** `Docs: session_briefs/CERTIFICATION_STANDARDS_PR2A_2026-12-26.md` (copy this locked brief into `session_briefs/CERTIFICATION_STANDARDS_PR2A_2026-12-26.md` in the PR).
**Open questions:** none.

---

## 0. Tim's locked decisions (`t2703s10705`, D8 updated by `t2706s10714`)

| ID | Locked decision | Binding requirement in PR 2A |
|---|---|---|
| **D1** | Approve PR 2A / 2B / 2C split (Phase 3 certifier packet after 2C) | PR 2A ships additive columns + D5 trigger + capture UI + D7 Reports Hub columns only. `grazing_seasons`, `supplement_logs`, and `certification_attachments` wait for PR 2B. |
| **D2** | Store `certification_standards` and `grazing_seasons` per **operation** | `operations.certification_standards text[] NOT NULL DEFAULT '{}'`. Editable by owner/admin only (inherits `operations` UPDATE RLS). |
| **D3** | Text reference fields in PR 2A + private GTHO file uploads in PR 2B | PR 2A adds text ref columns (`organic_certificate_ref`, `supplier_attestation_ref`, `aga_affidavit_ref`, `receipt_ref`). Zero storage buckets or file uploaders in PR 2A. |
| **D4** | Keep Farm Assistant / MCP catalogs unchanged in PR 2A | Zero edits to `src/features/connector/entity-fields.js`, `src/features/connector/table-catalog.js`, `src/features/connector/server/*`, or `TOOL_VERSION` (stays `'16'`). Same precedent as migration 075. |
| **D5** | Restrict animal disqualification changes to **owners/admins only** | Enforced **both** in Postgres (`BEFORE INSERT OR UPDATE` trigger on `public.animals`) **and** in the UI (read-only for non-admin members; editable for owners/admins). |
| **D6** | Turn on standard-based threshold callouts in PR 2C once `grazing_seasons` exists | **Zero** pass/fail or threshold callouts (30% / 60% DMI, 120 / 150 days, "Meets" / "Below") in PR 2A. Reports Hub remains neutral. |
| **D7** | Surface new attestation, origin, disqualification, and treatment-class fields in Reports Hub during Phase 2 | Added in PR 2A (screen + CSV), gated by `isCertificationCaptureReleased()` so held mode matches Phase 1 byte-for-byte. |
| **D8** | `t2706s10714` (12:11 PM ET; Tim had not meant to skip it on `t2703s10705`): "D8: Convert deletes of certification-relevant records (batches, animals, treatments) into archiving so nothing is silently lost before 5 years." | Once 076 is released, every user delete of a `batches`, `animals`, or `animal_treatments` row becomes an archive (§4.6). Migration 076 adds a `BEFORE DELETE` guard on those three tables so an `authenticated` hard delete is refused, except inside a fenced backup restore (§1.3). Archived records stay in Reports Hub history and certification trace, and leave active pickers and lists unless "Show archived" is on. |

Accessibility rule (Tim, Dec 24 2026): Tim has trouble distinguishing some colors. Every warning, status cue, or badge added in PR 2A must pair any color with a distinct **icon or shape AND a text label** — never color alone.

---

## 1. Provisional Migration 076 SQL (FILE ONLY / HELD)

**File:** `supabase/migrations/076_certification_standards_capture.sql`
**Apply rule:** **FILE ONLY** in PR 2A. Never apply to production from a build session. Production apply happens only after PR 2A merges, a verified prod backup passes restore/parity checks, and Tim approves the apply card (see §8).

### 1.1 Exact DDL (25 additive columns across 5 existing tables + D5 trigger + D8 delete guards)

All new columns are additive, inherit each table's existing RLS policies, and perform no backfill. Every boolean attestation is nullable (`NULL` = not recorded; `true`/`false` = explicitly recorded; unknown is never `false`).

```sql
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
  IF current_user NOT IN ('authenticated', 'anon') THEN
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
```

### 1.2 Why the D5 trigger is safe for ordinary sync and migrations
- `public.is_operation_admin(NEW.operation_id)` (`056_operation_members_owner_admin_rls.sql:22-30`) checks `operation_members` where `operation_id = p_operation_id AND user_id = auth.uid() AND accepted_at IS NOT NULL AND role IN ('owner', 'admin')`.
- When a non-admin member edits an animal's tag, weight, notes, origin, or exit fields, the client preserves the existing disqualification fields unchanged; `IS NOT DISTINCT FROM` matches on all 4 columns and the trigger returns `NEW` immediately.
- When a non-admin member attempts to set or alter any of the 4 columns via UI, API, or crafted PostgREST request, Postgres rejects with `42501` (`insufficient_privilege`).
- Migrations, SQL Editor restores, and `service_role` jobs bypass the check via `current_user NOT IN ('authenticated', 'anon') OR auth.uid() IS NULL`.

### 1.3 D8 delete guards: why refusal, and what stays working
- **Current delete paths at `90315bff`:** batches are hard-deleted with their location balances and moves by `deleteBatchWithLocations` (`src/features/feed/batch-balances.js:346-352`), called from the feed list (`src/features/feed/index.js:385`) and batch detail (`src/features/feed/batch-detail.js:341`). Animals are hard-deleted from Edit Animal (`deleteAnimalFromEdit`, `src/features/animals/index.js:2182-2191`, `rejectOnFk: true`) and by the device-local undo of a partial composite cull (`src/features/animals/cull-sheet.js:444`) and a composite split (`src/features/animals/split-heads.js:451`). `animal_treatments` has **no** delete control in the UI; its `animal_treatments_delete` policy still lets any accepted member delete through the API. Farm Assistant has no delete tool (archive only, `src/features/connector/server/writes.js`).
- **Why the guard refuses instead of converting the DELETE into an UPDATE:** a `BEFORE DELETE` trigger that updates the same row and returns `NULL` raises "tuple to be deleted was already modified by an operation triggered by the current command". Refusal keeps the row. The released client never sends these deletes (§4.6), so refusal is only a backstop for stale clients, queued deletes from older builds, and direct API calls.
- **Backup restore keeps working:** `importOperationBackup` (`src/data/backup-import.js:196-206`) deletes every operation row as the signed-in user, but only after `assistant_restore_prepare` installs a row in `public.assistant_restore_fences` (`040_assistant_host_artifacts.sql:728-736`, `:793-821`). The guard allows the delete while that fence exists. A restore is an explicit user action that first saves a safety backup, so it is not a silent loss.
- **Child rows:** `batch_location_balances` and `batch_adjustments` cascade from `batches` (`037:11`, `:47`; `004:96`). Because the batch delete is refused, those cascades never run for a signed-in user. `animal_treatments.animal_id` has no cascade.
- **Existing DELETE policies are not dropped or rewritten.** The trigger runs before the delete and refuses it; RLS stays as it is.
- **Apply-to-release window:** the guard exists from the moment 076 is applied, while the live web app still runs the held build until the schema-76 release PR. In that window an old Delete tap is refused by the server; the row stays, and the next pull brings it back on the device. Nothing is lost. Keep that window short by running the release PR promptly after the verified apply.

---

## 2. Held-Migration Registration & Client Data Layer (075 Pattern)

Follow the exact held-migration pattern from migration `075` (`bae5a698`):

### 2.1 `src/data/schema-release.js`
- Keep `RELEASED_SCHEMA_VERSION = 75`.
- Add:
  ```js
  export const CERTIFICATION_CAPTURE_SCHEMA_VERSION = 76;
  export const HELD_SCHEMA_VERSIONS = [76];
  ```
- Add `76` to `STAGED_COLUMNS`:
  ```js
  76: {
    operations: ['certification_standards'],
    batches: [
      'forage_crop_stage', 'grain_free_attested', 'organic_certified',
      'organic_certificate_ref', 'supplier_attestation_ref',
    ],
    animals: [
      'origin_type', 'born_raised_usa', 'source_farm', 'source_program_status',
      'acquired_date', 'aga_affidavit_received', 'aga_affidavit_ref',
      'exit_type', 'exit_destination',
      'disqualified_standards', 'disqualified_at', 'disqualification_reason', 'certifier_notified_at',
      'archived_at',
    ],
    animal_treatments: ['treatment_class', 'receipt_ref', 'archived_at'],
    event_paddock_windows: ['confinement_reason', 'confinement_note'],
  },
  ```
- Export the gate helper:
  ```js
  export function isCertificationCaptureReleased(
    ceiling = RELEASED_SCHEMA_VERSION,
    held = HELD_SCHEMA_VERSIONS,
  ) {
    return (
      Number.isInteger(ceiling) &&
      ceiling >= CERTIFICATION_CAPTURE_SCHEMA_VERSION &&
      !held.includes(CERTIFICATION_CAPTURE_SCHEMA_VERSION)
    );
  }
  ```
- Because `HELD_SCHEMA_VERSIONS = [76]` and `STAGED_COLUMNS[76]` lists all 25 columns, `tests/unit/connector/entity-fields.test.js` automatically excludes them from `src/features/connector/entity-fields.js` while held (zero MCP catalog diff in PR 2A, satisfying D4).

### 2.2 `src/data/backup-migrations.js`
Add entry `75` (migrating v75 backups → v76, absent-only defaults so existing values are preserved):
- `operations`: `if (!Object.hasOwn(row, 'certification_standards')) row.certification_standards = [];`
- `batches`: set `forage_crop_stage`, `grain_free_attested`, `organic_certified`, `organic_certificate_ref`, `supplier_attestation_ref` to `null` when absent.
- `animals`: set `origin_type`, `born_raised_usa`, `source_farm`, `source_program_status`, `acquired_date`, `aga_affidavit_received`, `aga_affidavit_ref`, `exit_type`, `exit_destination`, `disqualified_at`, `disqualification_reason`, `certifier_notified_at`, `archived_at` to `null` when absent; set `disqualified_standards` to `[]` when absent.
- `animal_treatments`: set `treatment_class`, `receipt_ref`, `archived_at` to `null` when absent.
- `event_paddock_windows`: set `confinement_reason`, `confinement_note` to `null` when absent.
- Bump `b.schema_version = 76` and `op.schema_version = 76` on `b.tables?.operations || []`.

### 2.3 Entity Modules (5 files)
Add camelCase `FIELDS`, `create()`, `validate()`, gated `toSupabaseShape()`, and `fromSupabaseShape()` to:
1. **`src/entities/operation.js`**:
   - `certificationStandards` (`sbColumn: 'certification_standards'`, `type: 'text[]'`, default `[]`).
   - Normalize helper `normalizeStandardsArray(val)`: filters to `['aga', 'nop', 'opt']`, deduplicates, sorts alphabetically (`aga`, `nop`, `opt`).
   - `toSupabaseShape`: include `certification_standards` **only** when `isCertificationCaptureReleased()`.
   - `fromSupabaseShape`: `certificationStandards: Array.isArray(row.certification_standards) ? normalizeStandardsArray(row.certification_standards) : []`.
2. **`src/entities/batch.js`**:
   - `forageCropStage` (`forage_crop_stage`), `grainFreeAttested` (`grain_free_attested`), `organicCertified` (`organic_certified`), `organicCertificateRef` (`organic_certificate_ref`), `supplierAttestationRef` (`supplier_attestation_ref`).
   - Trim text refs with `nullableText` (`src/data/schema-columns.js`); validate enum & max length 120 when non-null.
   - `toSupabaseShape`: spread the 5 columns **only** when `isCertificationCaptureReleased()`.
3. **`src/entities/animal.js`**:
   - `originType` (`origin_type`), `bornRaisedUsa` (`born_raised_usa`), `sourceFarm` (`source_farm`), `sourceProgramStatus` (`source_program_status`), `acquiredDate` (`acquired_date`), `agaAffidavitReceived` (`aga_affidavit_received`), `agaAffidavitRef` (`aga_affidavit_ref`), `exitType` (`exit_type`), `exitDestination` (`exit_destination`), `disqualifiedStandards` (`disqualified_standards`, default `[]`), `disqualifiedAt` (`disqualified_at`), `disqualificationReason` (`disqualification_reason`), `certifierNotifiedAt` (`certifier_notified_at`), `archivedAt` (`archived_at`, D8).
   - Normalize `disqualifiedStandards` with `normalizeStandardsArray`; trim text refs (120 chars for `sourceFarm`, `agaAffidavitRef`, `exitDestination`; 500 chars for `disqualificationReason`); validate enums.
   - `toSupabaseShape`: spread the 14 columns **only** when `isCertificationCaptureReleased()`.
4. **`src/entities/animal-treatment.js`**:
   - `treatmentClass` (`treatment_class`), `receiptRef` (`receipt_ref`), `archivedAt` (`archived_at`, D8).
   - Validate enum & max length 120 when non-null.
   - `toSupabaseShape`: spread the 3 columns **only** when `isCertificationCaptureReleased()`.
   - `batches.archived` already exists and is already mapped; D8 adds no batch column.
5. **`src/entities/event-paddock-window.js`**:
   - `confinementReason` (`confinement_reason`), `confinementNote` (`confinement_note`).
   - Validate enum & max length 500 when non-null.
   - `toSupabaseShape`: spread the 2 columns **only** when `isCertificationCaptureReleased()`.

---

## 3. Shared Pure Helpers & Copy (`src/features/cert/certification-helpers.js` + `en.json`)

Create one small pure helper module `src/features/cert/certification-helpers.js` (no DOM, no `src/calcs/` edits) exporting:
- Constants & label maps for:
  - `CERT_STANDARDS = ['aga', 'nop', 'opt']` (labels: `AGA Grassfed`, `USDA Organic (NOP)`, `OPT Grass-Fed Organic`; short codes: `AGA`, `NOP`, `OPT`).
  - `FORAGE_CROP_STAGES` (`vegetative` → "Vegetative", `boot` → "Boot", `late_boot` → "Late boot", `headed_pre_dough` → "Headed (pre-dough)", `dough_or_later` → "Dough or later", `mature` → "Mature", `not_applicable` → "Not applicable", `unknown` → "Unknown").
  - `ORIGIN_TYPES` (`born_on_farm` → "Born on farm", `purchased` → "Purchased", `unknown` → "Unknown").
  - `SOURCE_PROGRAM_STATUSES` (`aga_certified` → "AGA Certified", `aga_stocker` → "AGA Stocker", `nop_certified` → "NOP Certified", `opt_certified` → "OPT Certified", `none` → "None", `unknown` → "Unknown").
  - `EXIT_TYPES` (`sold` → "Sold", `harvested` → "Harvested", `died` → "Died", `other` → "Other").
  - `TREATMENT_CLASSES` (`antibiotic` → "Antibiotic", `hormone` → "Hormone", `synthetic_parasiticide` → "Synthetic parasiticide", `vaccine` → "Vaccine", `mineral_supplement` → "Mineral / supplement", `other` → "Other").
  - `CONFINEMENT_REASONS` (`inclement_weather` → "Inclement weather", `health_safety` → "Health / safety", `birthing_weaning` → "Birthing / weaning", `shearing_sorting_handling` → "Shearing / sorting / handling", `pasture_protection` → "Pasture / soil protection", `breeding` → "Breeding", `night_confinement` → "Night confinement", `other` → "Other").
- `getOperationStandards(operation)`: returns normalized `string[]` (always `[]` when `!isCertificationCaptureReleased()`).
- `hasAnyStandard(standards)`, `hasStandard(standards, code)`.
- `shouldWarnOptWithoutNop(standards)`: `true` iff `opt` is included and `nop` is not.
- `optNoticeDeadlineDate(disqualifiedAtIso, tz)`: given an ISO `timestamptz` string and farm IANA timezone, computes the local date `YYYY-MM-DD` plus 10 calendar days (using UTC date arithmetic on the local `YYYY-MM-DD` date string so results are identical under `TZ=UTC` and `TZ=America/New_York`).
- `formatTriState(val)`: `true` → `"Yes"`, `false` → `"No"`, `null`/`undefined` → `"—"` (screen) / `""` (CSV).
- `isAnimalArchived(animal)`: `animal?.archivedAt != null`. `isTreatmentArchived(t)`: `t?.archivedAt != null`. Both return `false` when `!isCertificationCaptureReleased()`, so held mode filters nothing new.
- `formatStandardsList(arr)`: e.g. `['aga','opt']` → `"AGA, OPT"`; empty → `"—"` (screen) / `""` (CSV).

All user-facing screen strings live in `src/i18n/locales/en.json` under `cert.*` and `reports.*`. CSV headers are literal English (matching existing Reports Hub convention).

---

## 4. UI Capture Specification (all gated by `isCertificationCaptureReleased()`)

While `isCertificationCaptureReleased()` is `false` (held mode), **zero** new UI controls render on any screen.

### 4.1 Operation Settings — Certification Standards (`src/features/settings/index.js`)
- Add a `Certification standards` card (`data-testid="settings-cert-standards"`) in Settings, placed near the Members section (`renderMembersSection(operationId)`, `src/features/settings/index.js:99`), gated by `isCertificationCaptureReleased()`.
- Resolve current user role using existing `getCurrentUserRole(operationId)` (same pattern as `renderMembersSection`, `:614`).
- **Owner/admin (`role === 'owner' || role === 'admin'`):**
  - Three checkboxes: `AGA Grassfed` (`aga`), `USDA Organic (NOP)` (`nop`), `OPT Grass-Fed Organic` (`opt`). Default all unchecked (`[]`).
  - Helper text: `"Leave all unchecked for neutral pasture metrics only. Turning a standard off hides hints, never saved data."`
  - Saving calls `update('operations', operation.id, { certificationStandards }, OperationEntity.validate, OperationEntity.toSupabaseShape, 'operations')`.
  - **Informational warning (icon + text, never color alone):** when `opt` is checked and `nop` is unchecked, show an inline warning banner (`data-testid="cert-opt-without-nop-warning"`, `role="status"`) with warning icon `⚠` + text: `"OPT requires NOP organic certification, or applying for both together."` Never blocks saving.
- **Non-admin member:** read-only display listing enabled standards (or `"None (neutral metrics only)"`) and hint `"Only operation owners and admins can change certification standards."`

### 4.2 Purchased Hay Batch Attestations (`src/features/feed/batch-sheets.js`)
- Below the existing `Supplier` field (`batch-sheets.js:471`), when `isCertificationCaptureReleased()` AND (`hasAnyStandard(standards)` OR editing a batch that already has any attestation column populated):
  - Collapsible or grouped optional section `Certification attestations` (`data-testid="batch-cert-section"`).
  - Subtitle when `source === 'purchase'`: `"Optional supplier attestations for this purchased batch."` (Still available for other sources so records are never blocked.)
  - Fields:
    1. `Forage crop stage` (`<select>`, default `""` = "Not recorded" → `null`, plus all 8 `FORAGE_CROP_STAGES`).
    2. `Grain-free attested` (three-state `<select>`: `""` = "Not recorded" → `null`, `"true"` = "Yes", `"false"` = "No").
    3. `Organic certified` (three-state `<select>`: `""` = "Not recorded" → `null`, `"true"` = "Yes", `"false"` = "No") — shown when `nop` or `opt` enabled OR already populated.
    4. `Organic certificate ref` (`<input type="text" maxlength="120">`, placeholder `"Certificate # or certifier"`) — shown when `nop` or `opt` enabled OR already populated.
    5. `Supplier attestation ref` (`<input type="text" maxlength="120">`, placeholder `"Affidavit, letter, tear tag, or receipt #"`).
  - **Batch detail view** (`src/features/feed/batch-detail.js`): when `isCertificationCaptureReleased()` and any attestation field is non-null, show a read-only `Certification attestations` block so entered records remain reviewable even if standards are later turned off.
  - `src/features/feed/delivery.js` ("Deliver feed") is **unchanged**.

### 4.3 Animal Origin, Appendix D Affidavit, Exit & Disqualification (`src/features/animals/index.js` & `src/features/animals/cull-sheet.js`)
- **Add/Edit Animal sheet (`openAnimalSheet`, `src/features/animals/index.js:2204`):**
  When `isCertificationCaptureReleased()` AND (`hasAnyStandard(standards)` OR editing an animal that already has any certification/disqualification field populated):
  1. **Origin & traceability** group (`data-testid="animal-cert-origin-section"`):
     - If `animal.isBulk === true`, show explicit lot hint: `"Recorded for the whole lot (N head)."` using `bulkHeadCount`.
     - `Origin` (`<select>`: `""` = "Not recorded", `born_on_farm`, `purchased`, `unknown`).
     - `Born & raised in USA` (three-state `<select>`: `""` = "Not recorded", `"true"` = "Yes", `"false"` = "No") — shown when `aga` enabled or already populated.
     - `Source farm` (`<input type="text" maxlength="120">`).
     - `Source program status` (`<select>`: `""` = "Not recorded" + 6 `SOURCE_PROGRAM_STATUSES`).
     - `Acquired date` (`<input type="date">`).
     - When `aga` enabled or already populated: `AGA Appendix D affidavit received` (three-state `<select>`) and `AGA affidavit ref` (`<input type="text" maxlength="120">`).
  2. **Exit traceability** fields:
     - On **`src/features/animals/cull-sheet.js`** (when `isCertificationCaptureReleased()` AND `hasAnyStandard(standards)`): optional `Exit type` (`<select>`: `""` = "Not recorded", `sold`, `harvested`, `died`, `other`) and `Exit destination` (`<input type="text" maxlength="120">`, placeholder `"Buyer, processor, or destination"`). Persists alongside existing `cullDate` (no second exit date column) and `cullReason`. For partial composite culls that spawn a culled bulk lot, copy `exitType` and `exitDestination` onto the spawned culled lot row.
     - On `openAnimalSheet` for an already-inactive/culled animal (or when already populated): editable `Exit type` and `Exit destination` beside existing cull info.
  3. **Program disqualification** section (`data-testid="animal-cert-disqualification-section"`, **D5**):
     - Always human-set — GTHO never auto-sets disqualification from a treatment.
     - If `animal.isBulk === true`, show hint: `"Disqualification applies to the whole lot (N head)."`
     - Resolve user role via `getCurrentUserRole(operationId)`:
       - **Owner/admin:** editable checkboxes for `disqualifiedStandards` (`AGA`, `NOP`, `OPT`), `Disqualified date/time` (`<input type="date">` persisted as ISO `timestamptz` — or `datetime-local` converted cleanly to ISO `timestamptz`; default noon UTC on date-only entry to avoid timezone day-shift when displaying the date), `Disqualification reason` (`<textarea maxlength="500">`), and `Certifier notified` (`<input type="date">` persisted as ISO `timestamptz`, shown when `opt` or `nop` enabled or already populated).
       - **Non-admin member:** strictly read-only summary showing current disqualified standards (or `"None"`), dates, reason, and notice `"Only operation owners and admins can change program disqualification."` (`data-testid="animal-disqualification-readonly-note"`). Save handler preserves existing `disqualifiedStandards`, `disqualifiedAt`, `disqualificationReason`, and `certifierNotifiedAt` verbatim so sync updates to other animal fields pass the D5 Postgres trigger cleanly.
     - **Informational OPT 10-day notice warning (icon + text, never color alone):** when `hasStandard(standards, 'opt')` AND `disqualifiedStandards.includes('opt')` AND `!certifierNotifiedAt`, render warning banner (`data-testid="animal-opt-notice-warning"`, `role="status"`) with icon `⚠` + text: `"OPT: notify the certifier within 10 calendar days of disqualification"` (appending `" (by YYYY-MM-DD)."` when `disqualifiedAt` is set). Never blocks saving.
     - On animal card/detail header: if `disqualifiedStandards.length > 0`, show a neutral-contrast badge with icon `⊘` + text label e.g. `"Disqualified: AGA"` (never color alone).

### 4.4 Treatment Classification & Receipt Ref (`src/features/health/treatment.js`)
- In `openTreatmentSheet` (`src/features/health/treatment.js:24`), when `isCertificationCaptureReleased()` AND `hasAnyStandard(standards)`:
  - Add optional `Treatment class` (`<select>`, `data-testid="treatment-class-select"`, default `""` = "Not classified" → `null` + 6 `TREATMENT_CLASSES`).
  - Add optional `Receipt / invoice ref` (`<input type="text" maxlength="120">`, `data-testid="treatment-receipt-ref-input"`, placeholder `"Optional receipt or invoice #"`).
  - **Informational AGA antibiotic warning (icon + text, never color alone):** when `hasStandard(standards, 'aga')` AND `treatmentClass === 'antibiotic'`, show inline warning banner (`data-testid="treatment-aga-antibiotic-warning"`, `role="status"`) with icon `⚠` + text: `"Antibiotic recorded. AGA: market animals treated with antibiotics lose AGA status. Review this animal's program status."` Never blocks saving, never auto-disqualifies, never withholds treatment.

### 4.5 Off-Pasture / Confinement Reason (`src/features/events/no-pasture.js` + 5 callers)
- Add a shared UI helper `renderConfinementReasonFields({ reason, note, visible, testIdPrefix })` in `src/features/events/no-pasture.js`:
  - `Reason off pasture (optional)` (`<select>`, default `""` = "Not recorded" → `null` + 8 `CONFINEMENT_REASONS`).
  - `Confinement note (optional)` (`<input type="text" maxlength="500">` or `<textarea rows="2" maxlength="500">`).
- Wire it into the 5 existing paddock-window flows (`move-wizard.js`, `place-wizard.js`, `submove.js`, `edit-paddock-window.js`, `events/index.js`), gated by `isCertificationCaptureReleased()` AND (`hasAnyStandard(standards)` OR existing window already has `confinementReason`/`confinementNote`):
  - Visible whenever the window is flagged `noPasture === true` **OR** its destination location has `type === 'confinement'` (`isConfinementLocation`, `src/calcs/location-type.js:4`).
  - When neither `noPasture` nor confinement location is active on a new window, hide the fields and save `confinementReason: null, confinementNote: null`.
  - When editing an existing window that already has a reason/note, keep the fields visible so the user can review or clear them.

### 4.6 D8: deletes of batches, animals, and treatments become archives (gated by `isCertificationCaptureReleased()`)

While 076 is held, every delete path below behaves exactly as it does at `90315bff`.

**Batches** (`src/features/feed/index.js:378-390`, `src/features/feed/batch-detail.js:331-343`):
- Once released, remove the **Delete** buttons (`feed-batch-delete-<id>`, `feed-batch-detail-delete-<id>`). The existing **Archive** / **Restore** buttons (`batches.archived`, `batch-detail.js:316-330`) are the only removal path. Archive keeps the batch row, its location balances, and its moves, so Stored feed trace keeps the batch history.
- `deleteBatchWithLocations` stays exported for held mode and tests, but once released it must not be reachable from the UI. If called while released, it archives the batch (`update('batches', id, { archived: true }, …)`) and deletes no balances or moves.

**Animals** (`src/features/animals/index.js:2898`, `deleteAnimalFromEdit`):
- Once released, the Edit Animal **Delete** button becomes **Archive** (`data-testid="animal-archive-<id>"`). Confirm copy: `"Archive this animal? It stays in reports and history and can be restored."`
- Archive is `update('animals', id, { archivedAt: new Date().toISOString() }, AnimalEntity.validate, AnimalEntity.toSupabaseShape, 'animals')`. It does **not** check `findAnimalChildRecords`: archiving is allowed even when the animal has memberships, treatments, or offspring links, because nothing is removed. The old `animal.cannotDeleteHasRecords` block does not apply to Archive.
- Archiving does not change `active`, `cullDate`, memberships, or child rows. Cull stays cull.
- **Archived animals are hidden** from the active Animals list, the culled list, group member lists, sire/dam pickers, and every other operational animal picker (the places that already filter `active !== false`, plus the culled filter `active === false`).
- Add a **Show archived** toggle on the Animals list (`data-testid="animals-show-archived"`), session-only like `feed-show-archived` (`src/features/feed/index.js:44`). When on, archived animals are listed with a badge: icon `▣` + text `Archived` (never color alone). Opening one shows **Restore** (`data-testid="animal-restore-<id>"`), which sets `archivedAt: null`. Any accepted member may archive or restore an animal; D5 restricts only the disqualification columns.
- **Undo paths:** once released, the partial composite cull undo (`cull-sheet.js:444`) and the composite split undo (`split-heads.js:451`) archive the spawned animal/lot (`archivedAt` set) instead of calling `remove('animals', …)`. The undo still restores the source composite's head count and memberships exactly as today. Weight-record and membership undo steps are unchanged. An archived spawned lot is hidden from lists and can be restored.

**Treatments** (animal edit sheet treatment history, `src/features/animals/index.js:2852-2868`):
- There is no treatment delete today, so no existing button is converted. Once released, each treatment history row gets **Archive** (`data-testid="treatment-archive-<id>"`), which sets `archivedAt` through `update('animalTreatments', …)`.
- Archived treatments are hidden from the default treatment history. A **Show archived** toggle (`data-testid="animal-treatments-show-archived"`) lists them with the `▣ Archived` badge and **Restore** (`archivedAt: null`).
- No code path calls `remove('animalTreatments', …)` today, and none may be added.

**Sync:** archive and restore are ordinary updates through the existing update queue. Once released, the client never enqueues a `delete` for `batches`, `animals`, or `animal_treatments` from these flows. `store.remove` itself is unchanged for other entities.

---

## 5. Reports Hub Additions (D7, screen + CSV — gated by `isCertificationCaptureReleased()`)

All D7 additions build cleanly on top of Phase 1 (`feat/reports-hub-cert-phase1`) and are gated by `certReleased = isCertificationCaptureReleased()` (mirroring 075's `supplierReleased` option so unit tests can test both held and released modes cleanly without mutating `schema-release.js`).

**Strict rules:**
- **Zero pass/fail threshold callouts (D6):** no "Meets" / "Below", no 30%/60% or 120/150-day badges.
- **Zero `src/calcs/*` edits:** look up new fields directly from the client store (`getAll('batches')`, `getAll('animals')`, `getAll('animalTreatments')`) by `batchId`/`animalId` so `gtho-mcp` and `gtho-onboarding` import graphs are untouched.
- **Fallbacks:** `—` (U+2014) on screen; empty string `""` in CSV.
- **Mobile `390×844`:** every table renders inside `.reports-table-scroll` with **zero horizontal page overflow**.

### 5.1 Stored feed inventory (`src/features/reports/stored-feed-inventory-report.js`)
Signature: `renderStoredFeedInventoryReport({ supplierReleased = isBatchSupplierReleased(), certReleased = isCertificationCaptureReleased() } = {})`.
When `certReleased` is `true`, append 5 columns after `Date` (preserving Phase 1's `Batch #` column after `Batch` and 075's `Supplier` column after `Source`):

| # | Screen header (`en.json`) | CSV header | Source field on `batches` | Format |
|---|---|---|---|---|
| 1 | `reports.colCropStage` ("Crop stage") | `Crop stage` | `forageCropStage` | Label from `FORAGE_CROP_STAGES` or `—` / `""` |
| 2 | `reports.colGrainFree` ("Grain-free") | `Grain-free` | `grainFreeAttested` | `Yes` / `No` / `—` (`""` CSV) |
| 3 | `reports.colOrganic` ("Organic") | `Organic` | `organicCertified` | `Yes` / `No` / `—` (`""` CSV) |
| 4 | `reports.colOrganicCertRef` ("Organic cert ref") | `Organic cert ref` | `organicCertificateRef` | Text or `—` / `""` |
| 5 | `reports.colSupplierRef` ("Supplier ref") | `Supplier ref` | `supplierAttestationRef` | Text or `—` / `""` |

### 5.2 Stored feed trace (`src/features/reports/stored-feed-trace-report.js`)
Signature: `renderStoredFeedTraceReport({ supplierReleased = isBatchSupplierReleased(), certReleased = isCertificationCaptureReleased() } = {})`.
When `certReleased` is `true`, append the exact same 5 columns (`Crop stage`, `Grain-free`, `Organic`, `Organic cert ref`, `Supplier ref`) at the end of the table and CSV, looked up by `row.batchId` (repeating per delivery row and shown on no-delivery rows, matching `Batch #`).

### 5.3 DMI by animal (`src/features/reports/dmi-by-animal-report.js`)
Signature: `renderDmiByAnimalReport({ certReleased = isCertificationCaptureReleased() } = {})`.
When `certReleased` is `true`, insert neutral traceability & disqualification columns after Phase 1's `Stored-only days` column and before `Partial / unknown` (`Flags`):

| # | Screen header (`en.json`) | CSV header(s) | Source field(s) on `animals` | Format |
|---|---|---|---|---|
| 1 | `reports.colOrigin` ("Origin") | `Origin` | `originType` | Label from `ORIGIN_TYPES` or `—` / `""` |
| 2 | `reports.colUsa` ("USA") | `Born & raised USA` | `bornRaisedUsa` | `Yes` / `No` / `—` (`""` CSV) |
| 3 | `reports.colAgaAffidavit` ("AGA affidavit") | `AGA affidavit`, `AGA affidavit ref` | `agaAffidavitReceived`, `agaAffidavitRef` | Screen: `Yes (ref)` / `Yes` / `No` / `—`; CSV: two separate columns |
| 4 | `reports.colExit` ("Exit") | `Exit type`, `Exit destination` | `exitType`, `exitDestination` | Screen: `Sold — Dest` / `Sold` / `—`; CSV: two separate columns |
| 5 | `reports.colDisqualified` ("Disqualified") | `Disqualified standards` | `disqualifiedStandards` | Screen: `⊘ AGA, OPT` (icon + text, never color alone) or `—`; CSV: `AGA, OPT` or `""` |

### 5.4 Animals report — Treatments classification & receipts (`src/features/reports/index.js`, `#/reports/animals`)
In `renderAnimalsTab()` (`src/features/reports/index.js:534`), when `isCertificationCaptureReleased()` is `true` and `treatments.length > 0`:
- Below the existing Treatment count by category cards, render a sortable table (using `renderSortableTable` inside `.reports-table-scroll`, `data-testid="reports-animals-treatments-cert-table"`) + `Export CSV` button (`data-testid="reports-animals-treatments-cert-csv"`, filename `treatments-certification.csv`):
  - Columns (screen & CSV): `Date`, `Animal`, `Treatment type`, `Product`, `Treatment class`, `Receipt ref`.
  - `Treatment class` renders label from `TREATMENT_CLASSES` or `—` (screen) / `""` (CSV).
  - `Receipt ref` renders text or `—` (screen) / `""` (CSV).
  - Sorted newest-first by `treatedAt` by default.
  - **D8:** once released, archived treatments stay in this table and CSV (retention), with a final column **Archived** (screen `reports.colArchived`; CSV `Archived`) showing `Archived` or blank. Before release the column is absent.

### 5.5 D8: archived records in Reports Hub

- Stored feed inventory and Stored feed trace already keep archived batches and show them through their existing **Show archived** toggles (`reports-stored-inv-show-archived`, `reports-feed-trace-show-archived`). Because Delete becomes Archive, a batch a user removes now stays available there. Do not change those toggles or `src/calcs/*`.
- DMI by animal keeps an archived animal's row for periods it was present, because the animal row still exists. No calc change, and no Archived column is added to DMI by animal in PR 2A.

---

## 6. Guardrails & Explicit Out of Scope

- **Zero MCP / Farm Assistant catalog edits (D4):** do not modify `src/features/connector/entity-fields.js`, `src/features/connector/table-catalog.js`, `src/features/connector/server/*`, or `TOOL_VERSION` (stays `'16'`).
- **Zero `src/calcs/*` edits:** Reports Hub reads new columns from the client store; edge function import graphs (`gtho-mcp`, `gtho-onboarding`) stay untouched.
- **Zero `OI-0221` / `stored-feed-budget.js` edits.**
- **Zero threshold callouts (D6):** no "Meets" / "Below" / pass-fail indicators anywhere.
- **D8 delete changes are limited to §1.3 and §4.6:** once released, batch, animal, and treatment deletes become archives, and the database refuses signed-in hard deletes outside a fenced backup restore. Deletes of every other entity (groups, memberships, weight records, classes, types, locations, and so on) are unchanged.
- **Zero file uploads / storage buckets (D3):** text reference fields only; private attachment bucket waits for PR 2B.
- **No real personal emails or secrets** in code, tests, fixtures, or Playwright evidence (`@example.com` only).
- **Release notes:** do **not** add user-facing release notes in the held migration PR (PR 2A keeps all features hidden behind `HELD_SCHEMA_VERSIONS = [76]`). User-facing release notes ship with the schema-76 release PR once 076 is live.

---

## 7. Verification, Tests & Playwright Evidence

### 7.1 Required Unit & SQL Contract Tests
1. **`tests/unit/cert-standards-076-held.test.js`** (mirroring `batch-supplier-075-held.test.js`):
   - `RELEASED_SCHEMA_VERSION === 75`, `HELD_SCHEMA_VERSIONS` equals `[76]`, `isCertificationCaptureReleased() === false`.
   - `STAGED_COLUMNS[76]` contains all 5 tables and all 25 column names.
   - None of the 5 entity `toSupabaseShape()` functions emit any 076 column while held.
   - Settings, batch sheet, animal sheet, treatment sheet, paddock window UI, and Reports Hub render zero 076 controls/columns while held.
   - **D8 held:** batch Delete buttons still call `deleteBatchWithLocations`; Edit Animal Delete still calls `remove('animals', …, { rejectOnFk: true })`; cull and split undo still remove the spawned animal; no Archive control on treatment rows; no Show archived toggle on Animals.
   - `076_certification_standards_capture.sql` exists, wraps DDL in `BEGIN; ... COMMIT;`, defines all 25 columns, CHECK constraints, `guard_animals_disqualification()`, trigger `animals_disqualification_guard`, `animals.archived_at`, `animal_treatments.archived_at`, `guard_certification_record_delete()` and its three `BEFORE DELETE` triggers, the `REVOKE TRUNCATE`, `REVOKE ALL`, and `UPDATE public.operations SET schema_version = 76 WHERE schema_version < 76;`.
2. **`tests/unit/cert-standards-076-released.test.js`** (mirroring `batch-supplier-075-released.test.js`, mocking `isCertificationCaptureReleased` → `true`):
   - Entity round-trip (`create` → `validate` → `toSupabaseShape` → `fromSupabaseShape`) for all 5 entities, including null vs false preservation, array deduplication/sorting, and trim/length validation.
   - `backup-migrations.js` `75 → 76` migration fills absent defaults without overwriting existing values.
   - Settings UI: owner/admin can toggle standards and save; OPT without NOP shows `cert-opt-without-nop-warning` with icon + text and still saves; non-admin sees read-only view.
   - Batch sheet: three-state selects keep `null` distinct from `false`; organic fields appear for `nop`/`opt`.
   - Animal sheet & cull sheet: origin, Appendix D (for `aga`), exit fields (reusing `cullDate`, bulk lot hint); **D5 UI guard**: owner/admin can edit disqualification and sees OPT 10-day notice warning (icon + text, correct +10 day date under UTC & `America/New_York`); non-admin sees read-only disqualification and editing other fields preserves existing disqualification values verbatim.
   - Treatment sheet: `treatmentClass` + `receiptRef`; AGA antibiotic warning (icon + text) never blocks save.
   - Paddock window flows: `confinementReason` + `confinementNote` appear for both `noPasture: true` and `locations.type === 'confinement'`, and save cleanly.
   - **D8 released:** batch Delete buttons are gone and Archive/Restore remain; `deleteBatchWithLocations` archives and removes no balances or moves. Edit Animal shows Archive, which works even when the animal has child records; archived animals are absent from active, culled, group, and sire/dam lists; Show archived lists them with the `▣ Archived` badge; Restore clears `archivedAt`. Cull and split undo archive the spawned lot and still restore the source head count. Treatment rows can be archived and restored; archived treatments are hidden by default in history. Animals report treatments table and CSV include archived treatments with the `Archived` column.
   - Reports Hub (D7): screen & CSV columns on Stored feed inventory, Stored feed trace, DMI by animal (building on Phase 1's `Batch #` and `% DMI from pasture` / day counts), and Animals treatments table; `—` on screen, `""` in CSV; zero threshold/pass-fail copy.
3. **D5 Postgres trigger verification (SQL test / `tests/sql/` or unit SQL assertion):**
   - Verify the exact trigger logic: (a) `authenticated` owner/admin INSERT/UPDATE of disqualification columns succeeds; (b) `authenticated` non-admin member INSERT with non-empty disqualification or UPDATE changing any of the 4 columns raises `42501`; (c) `authenticated` non-admin member UPDATE changing only `notes`/`tag_num` with unchanged disqualification columns succeeds; (d) `is_bot()` attempt raises `42501`; (e) `service_role` / `auth.uid() IS NULL` migration succeeds.
4. **D8 Postgres delete guard (SQL test / `tests/sql/` or unit SQL assertion):**
   - As an `authenticated` member, `DELETE` on `batches`, `animals`, and `animal_treatments` raises `42501`, and the row (plus batch balances and moves) still exists.
   - As an `authenticated` member while a restore fence row exists for that operation, the same `DELETE` succeeds.
   - As `service_role` / `postgres`, the `DELETE` succeeds.
   - `authenticated` has no `TRUNCATE` privilege on the three tables.
   - An `UPDATE` that sets `batches.archived = true`, or `animals.archived_at` / `animal_treatments.archived_at`, succeeds for an accepted member.
5. **Connector drift check:** `tests/unit/connector/entity-fields.test.js` passes with **zero** diff to `src/features/connector/entity-fields.js`.

### 7.2 Playwright Evidence (`390×844` & `1280×800`)
Capture PNGs + `measurements.json` (`consoleErrors: []`, `pageErrors: []`, zero horizontal page overflow) in `/workspace/gtho-evidence/cert-standards-pr2a/` and `/home/tim/Work/cert-standards-pr2a-evidence/`:
- With 076 release gate enabled in the test harness (or local preview override):
  1. Settings — Certification standards card (owner view with OPT-without-NOP warning visible).
  2. Batch edit sheet — Certification attestations section.
  3. Animal edit sheet — Origin & Disqualification (owner view with OPT 10-day warning + non-admin read-only view).
  4. Reports Hub — Stored feed inventory & DMI by animal at both `390×844` and `1280×800` (verifying zero horizontal page overflow and clean table scroll).
  5. D8 — Feed batch card and batch detail with no Delete button and Archive present; Edit Animal with Archive; Animals list with Show archived on and the `▣ Archived` badge; treatment history with an archived row shown. Both sizes.
- Use `@example.com` only if any email appears.

### 7.3 Writer & Box Gates
- Writer checks: `--check`, `lint`, `build`, `gen-calc-index --check`, `bundle-onboarding-cards --check`, `bundle-onboarding-prompt --check`, `test:hooks`, secret/email scan.
- Box full suite: `/workspace/gtho-test/run-pr.sh` in `TZ=UTC` and `TZ=America/New_York` — both PASS.
- Design PASS is the merge gate for PR 2A (held migration PR). No prod apply, no prod data write, and no edge redeploy occur on PR 2A merge.

---

## 8. Post-Merge Schema-76 Release Checklist (Separate Steps After PR 2A Merges)

Do **not** perform any of these inside PR 2A. Track them in sequence after PR 2A merges to `main`:

1. **Verified pre-076 prod backup:** take a full prod backup and run restore/parity verification (table count, row count, 0 diffs, SHA256SUMS). Record the backup ID.
2. **Tim approval card:** Orchestrator brings Tim the approval card for applying `076_certification_standards_capture.sql` to production (citing backup ID and PR 2A merge SHA).
3. **Prod apply & verification:** apply `076` on prod; verify `supabase_migrations.schema_migrations` ledger row, all 25 columns, CHECK constraints, `animals_disqualification_guard` trigger, the three `*_certification_retention_guard` delete triggers, `TRUNCATE` revoked from `authenticated` on the three tables, `REVOKE ALL`, and `operations.schema_version = 76` across all operations.
4. **Schema-76 Release PR** (separate PR, `chore(schema): release schema version 76`):
   - `src/data/schema-release.js`: bump `RELEASED_SCHEMA_VERSION = 76`, clear `HELD_SCHEMA_VERSIONS = []`. Keep `STAGED_COLUMNS[76]` as restore proof.
   - `scripts/demo-clone.mjs`: update schema version stamp to `76`.
   - `tests/unit/connector/entity-fields.test.js`: add the 25 migration-076 columns to `OUT_OF_SCOPE_COLUMNS` (`animals` and `animal_treatments` include `archived_at`) (following migration 075's `batches: ['supplier']` precedent so D4 keeps `entity-fields.js` unchanged after `HELD_SCHEMA_VERSIONS` clears).
   - Update schema-ceiling unit tests and add user-facing `src/data/release-notes.js` highlight for PR 2A, including that deleting a batch, animal, or treatment now archives it and keeps it in reports.
   - Run `node scripts/check-release-ceiling.mjs --function gtho-mcp --stamp 76` and `node scripts/check-release-ceiling.mjs --function gtho-onboarding --stamp 76`.
5. **Joint Edge Function redeploy (mandatory GTHO schema-release rule):** after the schema-76 release PR merges, redeploy **both** `gtho-mcp` (`--no-verify-jwt`) and `gtho-onboarding` (`verify_jwt: true`) — plus any other function matched by `git grep RELEASED_SCHEMA_VERSION` — so Farm Assistant never hits `schema_ahead`. Verify both function versions incremented and a Farm Assistant write preview and guided-setup action succeed cleanly.
