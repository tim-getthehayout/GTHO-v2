# Certification standards, Phase 2 — PR 2B: declared grazing seasons, supplement & mineral log, private certification attachments (held migration 077) (LOCKED)

**Status:** LOCKED (Saturday, Dec 26, 2026, ET). Ready for GTHO Build. Base is `main` after PR #818 (feed delivery from several storage locations) merged and went live.
**Source rulings:** Tim Joseph, locked decisions D1–D8: card `t2703s10705` (Dec 26, 2026, 11:44 AM ET) and D8 as updated on card `t2706s10714` (Dec 26, 2026, 12:11 PM ET), both relayed by Orchestrator. Schema-76 go-live was approved on card `t2717s10756` (Dec 26, 2026, 3:44 PM ET).
**Companion docs:**
- `/workspace/gtho-briefs/CERTIFICATION_STANDARDS_PR2A_2026-12-26.md` (PR 2A, schema 76, released; also in `session_briefs/`)
- `/workspace/gtho-briefs/CERTIFICATION_STANDARDS_PHASE2_PLAN_2026-12-26.md` §8 (PR 2B design) and §9 (sequencing)
- `/workspace/gtho-briefs/CERTIFICATION_STANDARDS_GAP_MAP_2026-12-26.md` §4.C
- `/workspace/gtho-briefs/MIGRATION_075_SUPPLIER_NAMES_LOCKED_2026-12-23.md` (held-migration and release pattern)

**Baseline inspected (read-only):** `main` @ `61baa18afaa0222bfe317af6073964e970046f8a` (PR #818, live stamp `b2026-12-26.2337-61baa18`), clone `/workspace/gtho-test/sha-61baa18afaa0`. Released schema `76` (`RELEASED_SCHEMA_VERSION = 76`, `HELD_SCHEMA_VERSIONS = []`, `src/data/schema-release.js:31,231`). Connector `TOOL_VERSION = '16'`. Latest migration file: `supabase/migrations/076_certification_standards_capture.sql`; `077` is free.
**Branch & base:**
- **Branch:** `feat/cert-standards-pr2b-seasons-supplements-attachments`
- **Base:** `main` @ `61baa18afaa0222bfe317af6073964e970046f8a` (or later `main` if another PR merges first; restack is fine).
**PR docs block (required by `AGENTS.md`):** `Docs: session_briefs/CERTIFICATION_STANDARDS_PR2B_2026-12-26.md` (copy this locked brief into `session_briefs/` in the PR).
**Open questions:** none. Every detail below is settled by D1–D8, the Phase 2 plan §8, and repo conventions (see §9 for the Design rulings that fill plan gaps).

---

## 0. Tim's locked decisions applied to PR 2B

| ID | Locked decision | Binding requirement in PR 2B |
|---|---|---|
| **D1** | PR 2A (done, schema 76) → **PR 2B** → PR 2C (threshold callouts) → Phase 3 (certifier audit packet) | PR 2B ships held migration `077`: `grazing_seasons`, `supplement_logs`, `certification_attachments` + private bucket, their capture UI, and D7 Reports Hub surfacing. |
| **D2** | `certification_standards` and `grazing_seasons` are per **operation** | `grazing_seasons.operation_id`, no `farm_id`. Writes are owner/admin only (same rule as `operations.certification_standards`); every accepted member can read. Targets are OPT / AGA / NOP. Down East Beef is not certified organic (AGA has no NOP prerequisite; OPT requires active NOP). Tim imports all hay. |
| **D3** | Text refs shipped in 2A; **private file uploads ship in 2B** | Private bucket `certification-attachments` + `certification_attachments` metadata. The 2A text ref columns stay as they are. |
| **D4** | Zero MCP catalog changes | `TOOL_VERSION` stays `'16'`. No edits to `src/features/connector/entity-fields.js`, `table-catalog.js`, `table-rules.js`, or `server/*`. The three new tables are **not** added to the connector catalog (it is generated from migrations 001–063 and pinned at `CATALOG_SCHEMA_VERSION = 63`). `connector_gate` and the look-only trio still go on the new tables. |
| **D5** | Animal disqualification is owner/admin-only (done in 2A) | Unchanged. PR 2B does not touch the disqualification columns or trigger. |
| **D6** | Threshold callouts (icon + text) wait for PR 2C, once `grazing_seasons` exists | **Zero** pass/fail, threshold, cap, or day-count compliance callouts in PR 2B (no 30% / 60% DMI, no 120 / 150 days, no OPT Table 2 or AGA Appendix A supplement caps, no "Meets" / "Below"). |
| **D7** | Surface new 2B records in Reports Hub during Phase 2 | §6: declared grazing seasons, supplement log, and attachment counts, screen + CSV, gated by `isCertificationRecordsReleased()`, neutral wording (respects `expectNeutral` in `tests/unit/reports-hub-cert-phase1.test.js`). |
| **D8** | Deletes of certification-relevant records become archiving (`archived_at` + server-side `*_certification_retention_guard` + `TRUNCATE` revoked from `anon`/`authenticated`) | All three new tables have `archived_at`, a `BEFORE DELETE` guard reusing 076's `public.guard_certification_record_delete()`, and `TRUNCATE` revoked. The bucket has **no DELETE policy**, so stored files are kept. The UI offers Archive / Restore only, never Delete. |

**Accessibility (Tim, Dec 24, 2026):** Tim has trouble distinguishing some colors. Every status, badge, pill, progress state, and error added in PR 2B pairs color with a distinct **icon or shape AND a text label**. Never color alone.

---

## 1. Scope and non-goals

**In scope**
1. `supabase/migrations/077_certification_seasons_supplements_attachments.sql` (FILE ONLY / HELD): three tables, RLS, guards, private bucket, storage policies, stamp 77.
2. Held-migration registration, three entity modules, sync / push / backup export / backup import / backup migration `76 → 77` wiring.
3. UI: Settings → **Declared grazing seasons**; Feed → **Supplement & mineral log**; reusable **Attachments** section on the operation (Settings), batch, animal, treatment, supplement log, and grazing season records.
4. Reports Hub (D7): declared grazing seasons on the Season report, supplement log on the Feed & DMI report, attachment counts on Stored feed inventory, Stored feed trace, DMI by animal, and the Animals treatments table.
5. Unit, SQL-contract, and Playwright evidence.

**Non-goals (explicitly out of scope)**
- **PR 2C threshold callouts (D6)** and any compliance verdict.
- **Phase 3 certifier audit packet** (combined print/PDF/CSV export, bundling attachment files).
- **MCP / Farm Assistant catalog changes (D4).** No new tools, no catalog regeneration.
- Grazing-season day counts per animal or group (derived compliance figures) — PR 2C / Phase 3.
- Any change to feed inventory, batch balances, feed allocation, intake math, `src/calcs/*`, `stored-feed-budget.js`, or parked OI-0221. A supplement log row never moves stock.
- Reusing `onboarding_files` / `onboarding-documents` (guided-setup only, owner-only, unsynced, scheduled deletion).
- Offline upload queueing of file bytes (uploads need a connection; see §4.4).
- Copying file bytes in JSON backup/restore or the demo clone (see §3.4).
- Changing any 076 object, column, trigger, or UI behavior.
- User-facing release notes (ship with the schema-77 release PR, §8).
- No real personal emails or secrets anywhere (fixtures use `@example.com` only).

---

## 2. Migration 077 SQL (FILE ONLY / HELD)

**File:** `supabase/migrations/077_certification_seasons_supplements_attachments.sql`
**Apply rule:** **FILE ONLY** in PR 2B. Never apply to production from a build session. Production apply happens only after PR 2B merges, a verified pre-077 prod backup passes restore/parity checks, and Tim approves the apply card (§8).

### 2.1 Design notes
- **Retention guard reuse:** 076 created `public.guard_certification_record_delete()` (SECURITY DEFINER; checks `COALESCE(NULLIF(current_setting('role', true), 'none'), session_user)`, allows the `assistant_restore_fences` restore). 077 attaches it to the three new tables and does **not** redefine it.
- **RLS:** the 063 pattern (member SELECT, `is_operation_member` INSERT, member UPDATE, `connector_gate`, conditional `connector_look_only_*` trio, anon revoked), except `grazing_seasons` writes require `is_operation_admin` (D2).
- **Bot writes:** bots are not accepted human members, so `is_operation_member` / `is_operation_admin` already exclude them; `connector_gate` and look-only add the standard restrictive layers. Storage policies also require `NOT is_bot()`.
- **Polymorphic subject:** `certification_attachments.subject_id` cannot be a foreign key, so a BEFORE INSERT trigger checks the subject exists in the same operation.
- **Immutability:** an attachment's file, path, subject, MIME, size, and uploader cannot change after insert. Corrections are Archive + upload a new file. Only `kind`, `label`, and `archived_at` are editable.
- **Storage UPDATE:** the task wording listed SELECT/INSERT/UPDATE policies. Design ruling: **no UPDATE policy**, because 067 made bucket objects immutable and an UPDATE policy would let a signed-in user overwrite a stored certificate in place, which is a silent loss under D8. SELECT and INSERT only; no DELETE.
- **Bucket name and path:** `certification-attachments` and `<operation_id>/<attachment_id>/<file_name>` (per this brief's task). The plan's earlier `certification-documents` name is superseded.
- **Size / types:** 10 MiB (`10485760`) per file; PDF, JPEG, PNG, WebP, HEIC, HEIF (phone photos of certificates, affidavits, tear tags, receipts).

### 2.2 Exact DDL

```sql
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
```

### 2.3 Why the guards are safe for sync, restore, and demo clone
- Archive and restore are ordinary UPDATEs (`archived_at` set / cleared), allowed by the UPDATE policies.
- Backup restore (`importOperationBackup`) deletes operation rows as the signed-in user only inside the `assistant_restore_prepare` fence, which the 076 guard allows. The DELETE policies exist for that path only.
- `service_role`, `postgres`, and the table owner (migrations, demo-clone loads) pass the guard.
- Apply-to-release window: 077 objects exist once applied, while the live app still runs ceiling 76 until the schema-77 release PR. The held client never reads or writes the new tables (`STAGED_TABLES[77]`), so nothing changes for users in that window. Still run the release PR promptly.

---

## 3. Held-migration registration and client data layer

### 3.1 `src/data/schema-release.js`
- Keep `RELEASED_SCHEMA_VERSION = 76`.
- Set `export const HELD_SCHEMA_VERSIONS = [77];` and add:
  ```js
  // Migration 077 (certification seasons, supplement log, attachments). HELD until its release PR.
  export const CERTIFICATION_RECORDS_SCHEMA_VERSION = 77;
  ```
- `STAGED_TABLES`: add `77: ['grazing_seasons', 'supplement_logs', 'certification_attachments'],`. Because `isTableReleased` hides tables whose staged version is above the ceiling, and the ceiling stays 76, pull, push, backup export, backup restore, and demo clone skip all three tables while held.
- `STAGED_COLUMNS`: add a restore proof listing every column of the three tables:
  ```js
  77: {
    grazing_seasons: ['id','operation_id','season_year','start_date','end_date','notes','archived_at','created_at','updated_at'],
    supplement_logs: ['id','operation_id','fed_on','fed_time','animal_id','group_id','batch_id','supplement_name','supplement_kind','amount','unit','head_count','receipt_ref','notes','archived_at','created_at','updated_at'],
    certification_attachments: ['id','operation_id','subject_type','subject_id','kind','label','file_name','storage_path','mime_type','byte_size','uploaded_by','archived_at','created_at','updated_at'],
  },
  ```
- Gate helper (held-aware, like `isCertificationCaptureReleased`):
  ```js
  export function isCertificationRecordsReleased(
    ceiling = RELEASED_SCHEMA_VERSION,
    held = HELD_SCHEMA_VERSIONS,
  ) {
    return Number.isInteger(ceiling)
      && ceiling >= CERTIFICATION_RECORDS_SCHEMA_VERSION
      && !held.includes(CERTIFICATION_RECORDS_SCHEMA_VERSION);
  }
  ```
- `isSchemaVersionReleased(77)` in the task means this helper: ceiling ≥ 77 **and** 77 not held. Do not add a differently named generic function.

### 3.2 Entity modules (3 new files)
Follow `src/entities/animal-lactation-period.js`: `FIELDS`, `create()`, `validate()`, `toSupabaseShape()` that throws `t('manualEntry.unreleasedSchema', { version: 77 })` unless `isCertificationRecordsReleased()`, and `fromSupabaseShape()`.
1. **`src/entities/grazing-season.js`** → `grazingSeasons`: `seasonYear` (integer 2000–2100), `startDate`, `endDate` (required dates, `endDate >= startDate`), `notes` (trim, empty → null, ≤ 500), `archivedAt`.
2. **`src/entities/supplement-log.js`** → `supplementLogs`: `fedOn` (required), `fedTime` (`HH:MM` 24-hour or null), `animalId`, `groupId` (at least one required), `batchId`, `supplementName` (trim, 1–120), `supplementKind` (enum or null), `amount` (> 0), `unit` (one of `kg`, `lb`, `g`, `oz`, `bale`, `sq bale`, `ton`, `bag`), `headCount` (integer > 0 or null), `receiptRef` (trim, 1–120 or null), `notes` (≤ 500 or null), `archivedAt`.
3. **`src/entities/certification-attachment.js`** → `certificationAttachments`: `subjectType`, `subjectId`, `kind`, `label` (≤ 120 or null), `fileName`, `storagePath`, `mimeType`, `byteSize`, `uploadedBy`, `archivedAt`. Validate the enums, the file-name pattern, and `storagePath === operationId + '/' + id + '/' + fileName`.

Register all three in `src/data/store.js` (entity list), `src/data/sync-registry.js` (`from`), `src/data/push-all.js` (`TO_SB_MAP`), `src/data/backup-export.js` (`{ paginate: false }`), and `src/data/backup-import.js` (restore order **after** `operations`, `batches`, `animals`, `groups`, `animal_treatments`: `grazing_seasons`, `supplement_logs`, then `certification_attachments`). Delete order in restore is the reverse.

### 3.3 `src/data/backup-migrations.js` — `76 → 77`
```js
// 076 → 077 (certification seasons, supplement log, attachments; held). Older backups get the
// three new tables empty. File bytes live in storage, not in the JSON backup. Stamp moves to 77.
76: (b) => {
  b.tables ??= {};
  b.tables.grazing_seasons ??= [];
  b.tables.supplement_logs ??= [];
  b.tables.certification_attachments ??= [];
  b.schema_version = 77;
  for (const op of b.tables.operations || []) op.schema_version = 77;
  return b;
},
```
While held, `CURRENT_SCHEMA_VERSION` is 76, so this step does not run and a 77 backup is refused as newer than the build (existing rule).

### 3.4 JSON backup/restore, storage bytes, and `scripts/demo-clone.mjs`
- **Metadata rows** of the three tables are in the JSON backup once 77 is released (they are farm data).
- **File bytes are not in the JSON backup.** They live in the private bucket, and **file copies are not yet in the prod backup** (corrected 2026-12-29). Existing pre-apply prod backups (pre-077/078, pre-079 and pre-080) hold the public schema plus storage bucket definitions and storage policies only; they contain no copies of the files. A storage-object step is being added to the pre-apply backup procedure and must be implemented and verified before farmers upload certification files (Backup restore coverage brief, 2026-12-29, §3). A JSON restore brings back metadata rows; the objects stay in the bucket because nothing deletes them, so restored rows still open. If an object is missing (for example a restore into another project), the Attachments row shows `⚠ File not available` (icon + text) and keeps its metadata.
- Restoring an older backup (≤ 76) into a 77 operation: the backup has no rows for the three tables, so restore replaces them with empty sets inside the fence. Their stored files remain in the bucket, unreferenced. Acceptable; note it in the PR body.
- **`scripts/demo-clone.mjs`:** `TARGET_SCHEMA_VERSION` stays `76` in PR 2B (held). The three tables are dropped by `isTableReleased` while the target is 76. The schema-77 release PR sets `TARGET_SCHEMA_VERSION = 77`. The clone never copies storage objects; because the uuid remap rewrites every uuid, cloned attachment rows (if any) would point at remapped paths with no object, so the release PR sets `t.certification_attachments = []` in the demo clone (metadata without files is not useful in the demo). Seasons and supplement logs are cloned normally.

---

## 4. UI specification (everything gated by `isCertificationRecordsReleased()`)

While held, **zero** new controls, routes, sections, or report columns render. Reuse `warningBanner`, `shapeBadge`, `archivedBadge`, `enumSelect`, `textInput` from `src/features/cert/certification-fields.js`. All copy lives in `src/i18n/locales/en.json` under `cert.*` (new keys) — exact English below.

Unlike 2A capture fields, 2B sections show whenever 77 is released, **whether or not** a standard is enabled, so records are never blocked. When no standard is enabled, show the hint `"Optional records for certification."`

### 4.1 Settings → Declared grazing seasons (`src/features/settings/grazing-seasons.js`)
- New card `data-testid="settings-grazing-seasons"`, placed directly after the Certification standards card (`renderCertificationStandardsCard`, `src/features/settings/index.js:101`).
- Title: `"Declared grazing seasons (certification)"`. Helper: `"The grazing season you declare for certification, by year. Separate from the reporting farm season. A season may have more than one range."`
- List: rows sorted by `seasonYear` desc, then `startDate` asc. Each row: `{seasonYear}`, `{startDate} – {endDate}`, `{days} days` (inclusive: `end − start + 1`, computed from date strings, no timezone math), notes if any.
- **Owner/admin:** **Add grazing season** (`settings-grazing-season-add`) opens an inline form or sheet: `Year` (number, default current year in the operation timezone), `Start date`, `End date` (date inputs), `Notes (optional)` (≤ 500), Save / Cancel. Each row has **Edit** and **Archive**; archived rows appear only with **Show archived** (`settings-grazing-seasons-show-archived`, session-only) with the `▣ Archived` badge and **Restore**.
- **Overlap warning (icon + text, never blocks):** if the saved range overlaps another non-archived range in the same operation (inclusive overlap), show `warningBanner('grazing-season-overlap-warning', 'Overlaps another declared grazing season range. Saved anyway.')`.
- Validation errors (icon `⚠` + text, `role="alert"`): end before start → `"End date must be on or after the start date."`; year out of range → `"Year must be between 2000 and 2100."`
- **Non-admin member:** read-only list plus `"Only operation owners and admins can change declared grazing seasons."` (`settings-grazing-seasons-readonly-note`). No add/edit/archive buttons.
- Each saved row (and the edit form) includes the Attachments section with `subject_type = 'grazing_season'` (for example a pasture plan).

### 4.2 Feed → Supplement & mineral log (`src/features/feed/supplement-log.js`)
- New section on the Feed screen (`#/feed`, `renderFeedScreen`, `src/features/feed/index.js:55`), placed after the Feed types section. Container `data-testid="feed-supplement-log"`.
- Title `"Supplement & mineral log"`. Helper: `"Record supplements and minerals fed to an animal or group. This does not change stored feed inventory."`
- **Log supplement** button (`feed-supplement-log-add`) opens a sheet (`supplement-log-sheet-wrap`, same `sheet-wrap` / `sheet-panel` pattern as the batch sheet):
  1. `Date` (date, default today in operation timezone) and `Time (optional)` (`<input type="time">`).
  2. `Animal or lot (optional)` select of non-archived animals (active and culled; archived excluded), and `Group (optional)` select of non-archived groups. At least one required; error `"Choose an animal, a group, or both."`
  3. `Supplement or mineral name` (text, required, ≤ 120).
  4. `Kind (optional)` select: Not recorded, Energy supplement, Alfalfa meal / pellets, Sprouted fodder, Manufactured feed cubes / pellets, Molasses, Mineral / vitamin, Other.
  5. `Amount` (number > 0) and `Unit` select: `kg`, `lb`, `g`, `oz`, `bale`, `sq bale`, `ton`, `bag`. Default `lb` for imperial operations and `kg` for metric.
  6. `Head count (optional)` (integer > 0). Hint when an animal/lot is a bulk lot: `"Lot of {count} head."`
  7. `Stored feed batch (optional)` select of non-archived batches (shows batch number / feed type). Hint: `"Link only. Inventory is not changed."`
  8. `Receipt / tear tag ref (optional)` (≤ 120).
  9. `Notes (optional)` (≤ 500).
- List: newest first by `fedOn`, then `fedTime`. Row: date (and time), name, kind label, `{amount} {unit}`, target (animal name / tag, group name, or both), `Per head: {amount/head} {unit}` when a head count is known (entered `headCount`, else the bulk lot's `bulkHeadCount`, else the group's current head count is **not** used), linked batch, receipt ref. Each row: **Edit**, **Archive**; **Show archived** toggle (`feed-supplement-log-show-archived`) reveals archived rows with `▣ Archived` and **Restore**.
- Any accepted member may add, edit, archive, restore.
- Editing an existing row shows the Attachments section (`subject_type = 'supplement_log'`) for receipts and tear tags. A new row shows `"Save this entry to attach files."` until saved.
- Never writes to `batches`, `batch_location_balances`, `event_feed_entries`, or any inventory table.

### 4.3 Reusable Attachments section (`src/features/cert/attachments-section.js`)
`renderAttachmentsSection({ operationId, subjectType, subjectId, saved })` returns a block `data-testid="cert-attachments-{subjectType}-{subjectId}"`.
- **Placements** (only when 77 is released):
  | Subject | Where |
  |---|---|
  | `operation` (`subjectId = operationId`) | Settings, directly after the Declared grazing seasons card, titled `"Operation certification documents"` (organic certificate, pasture plan). |
  | `batch` | Batch detail sheet (`openBatchDetails`, `src/features/feed/batch-detail.js:194`), after the read-only Certification attestations block. |
  | `animal` | Edit Animal sheet (`openAnimalSheet`, `src/features/animals/index.js:2249`), after the certification origin / disqualification sections; existing animals only. |
  | `treatment` | Each treatment history row in the Edit Animal sheet (`src/features/animals/cert-capture.js` ~338–390) gets an **Attachments ({n})** disclosure button (`treatment-attachments-{id}`) that expands the section for that treatment. |
  | `supplement_log` | Supplement log edit sheet (§4.2). |
  | `grazing_season` | Grazing season edit form (§4.1). |
  Unsaved new records show `"Save this record to attach files."`
- **Header:** `"Attachments"` with count of non-archived attachments.
- **List row:** file icon by type (`▤` PDF, `▣` image) + file name, kind label, label text, size (`1.2 MB`), upload date. Buttons: **Preview**, **Download**, **Edit details** (kind, label), **Archive**. Archived rows only with **Show archived**, with `▣ Archived` badge and **Restore**. No Delete anywhere.
- **Upload form:** `Kind` select (required): Organic certificate, Supplier attestation, Appendix D affidavit, Antibiotic receipt, Tear tag, Pasture plan, Other. `Label (optional)` ≤ 120. `File` `<input type="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif">` (on phones this offers camera / photos / files). **Upload** button.
- **Flow:** validate → generate attachment `id = crypto.randomUUID()` → sanitize file name (§4.4) → upload bytes to `certification-attachments` at `{operationId}/{id}/{fileName}` with `upsert: false` → on success `add('certificationAttachments', …)` metadata row through the normal sync queue. If the metadata insert fails validation, show the error; the uploaded object stays (no delete) and is unreferenced.
- **Progress:** show `↑ Uploading… {percent}%` (icon + text + a `<progress>` element) when progress is available, otherwise `↑ Uploading…`; then `✓ Uploaded` on success. Disable Upload while running.
- **Preview / download:** `supabase.storage.from('certification-attachments').createSignedUrl(path, 300)` (5 minutes), created on tap, never stored. Images open in an in-app preview dialog; PDFs open in a new tab. **Download** uses a signed URL with `{ download: fileName }`. Missing object → `⚠ File not available`.
- **Archive confirm copy:** `"Archive this attachment? It stays stored for certification records and can be restored."`
- Any accepted member may upload, edit details, archive, restore.

### 4.4 Validation errors and offline (icon + text, `role="alert"`)
| Condition | Message |
|---|---|
| No file chosen | `"Choose a file to upload."` |
| Type not allowed | `"Only PDF, JPEG, PNG, WebP, or HEIC files can be attached."` |
| Larger than 10 MiB | `"File is too large. Maximum size is 10 MB."` |
| Empty file | `"This file is empty."` |
| Offline (`navigator.onLine === false`) or network failure | `"Connect to the internet to upload or open attachments."` |
| Storage refuses (permission / policy) | `"Upload failed. Try again, or ask an operation owner."` |
**File-name sanitizing:** take the base name, replace every character outside `[A-Za-z0-9._-]` with `_`, strip leading characters that are not `[A-Za-z0-9]`, truncate to 120 keeping the extension, and use `file` if nothing remains. Store the sanitized name in `file_name`; the original name is not kept separately.
Metadata rows sync through the normal queue; file bytes are uploaded directly and are not queued offline.

### 4.5 Layout
Works at `390×844` and `1280×800`, light and dark, with zero horizontal page overflow. Sheets scroll vertically. Buttons have at least 44 px touch targets on mobile. Dark mode uses existing tokens (`--text2`, `--border`, card classes).

---

## 5. Shared helpers and copy
Add to `src/features/cert/certification-helpers.js` (pure, no DOM):
- `SUPPLEMENT_KINDS` and `ATTACHMENT_KINDS` label maps; `SUPPLEMENT_UNITS = ['kg','lb','g','oz','bale','sq bale','ton','bag']`; `ATTACHMENT_MIME_TYPES`; `ATTACHMENT_MAX_BYTES = 10485760`.
- `inclusiveDays(startDate, endDate)` using UTC date arithmetic on `YYYY-MM-DD` strings (identical under `TZ=UTC` and `TZ=America/New_York`).
- `grazingSeasonOverlaps(rows)` → set of ids that overlap another non-archived range.
- `supplementPerHead(row, animal)` → number or null.
- `sanitizeAttachmentFileName(name)`, `attachmentStoragePath(operationId, id, fileName)`.
- `isCertRecordArchived(row)` → `row?.archivedAt != null`, and `false` when `!isCertificationRecordsReleased()`.
- `countActiveAttachments(rows, subjectType, subjectId)` → non-archived count.

---

## 6. Reports Hub surfacing (D7; gated by `certRecordsReleased = isCertificationRecordsReleased()`)

Each renderer takes an options object default, mirroring 2A's `certReleased` option, so tests cover held and released modes without editing `schema-release.js`.

**Strict rules:** zero threshold / pass-fail / cap callouts (D6); zero `src/calcs/*` edits (read the new tables from the client store); `—` (U+2014) on screen and `""` in CSV for missing values; new headings and labels avoid the words `Meets`, `Below`, `OPT`, `AGA`, `NOP` so `expectNeutral` in `tests/unit/reports-hub-cert-phase1.test.js` keeps passing (kind label is `"Appendix D affidavit"`, not "AGA Appendix D"); tables inside `.reports-table-scroll`; zero horizontal page overflow at `390×844`.

### 6.1 Season report (`#/reports/season`, `renderSeasonTab`, `src/features/reports/index.js:701`)
Append a section `"Declared grazing seasons"` (`data-testid="reports-season-grazing-seasons"`) with a sortable table + CSV (`declared-grazing-seasons.csv`): `Year`, `Start`, `End`, `Days` (inclusive), `Notes`, `Attachments` (non-archived count), `Archived` (`Archived` or blank). All rows including archived (retention). Empty: `"No declared grazing seasons recorded."`

### 6.2 Feed & DMI report (`#/reports/feed`, `renderFeedDmiTab`)
Append a section `"Supplement & mineral log"` (`data-testid="reports-feed-supplement-log"`) listing rows whose `fedOn` falls in the report period, newest first, + CSV (`supplement-mineral-log.csv`): `Date`, `Time`, `Supplement`, `Kind`, `Amount`, `Unit`, `Animal / lot`, `Group`, `Head count`, `Per head`, `Batch`, `Receipt ref`, `Attachments`, `Archived`. Archived rows stay, marked in `Archived`.

### 6.3 Attachment counts
- Stored feed inventory and Stored feed trace: append column `Attachments` (screen `reports.colAttachments`, CSV `Attachments`) = non-archived attachment count for that batch, `0` shown as `0`.
- DMI by animal: append column `Attachments` = non-archived attachment count for that animal.
- Animals report treatments table (`reports-animals-treatments-cert-table`): append `Attachments` before the `Archived` column.
Counts are neutral numbers; no file names in reports.

---

## 7. Verification, tests, and Playwright evidence

### 7.1 Unit and SQL contract tests
1. **`tests/unit/cert-standards-077-held.test.js`**: `RELEASED_SCHEMA_VERSION === 76`, `HELD_SCHEMA_VERSIONS` equals `[77]`, `isCertificationRecordsReleased() === false`; `STAGED_TABLES[77]` lists the three tables and `isTableReleased` is false for each; `STAGED_COLUMNS[77]` lists every column; the three entities' `toSupabaseShape` throw while held; Settings, Feed, batch detail, animal sheet, treatment history, and Reports Hub render no 2B control or column; backup export omits the three tables; `077` file exists, is wrapped in `BEGIN; … COMMIT;`, creates the three tables, CHECKs, indexes, RLS, `connector_gate`, the three `*_certification_retention_guard` triggers, `REVOKE TRUNCATE`, bucket `certification-attachments` with `public = false`, and the stamp `UPDATE public.operations SET schema_version = 77 WHERE schema_version < 77;`; the file creates no storage UPDATE or DELETE policy for the bucket.
2. **`tests/unit/cert-standards-077-released.test.js`** (mock `isCertificationRecordsReleased` → true): entity round trips and validation; backup migration `76 → 77` adds empty tables and keeps existing rows; grazing seasons owner/admin edit vs member read-only, overlap warning icon + text, inclusive day count under both zones; supplement log validation (target required, amount > 0, unit list), per-head display, archive/restore, no inventory writes; attachments section on all six subjects, file-name sanitizing, type/size validation messages, progress text, archive/restore, no Delete control; Reports Hub sections and columns, `—` / `""`, `expectNeutral` still passes.
3. **`tests/sql/run-cert-standards-077.mjs`** (PGlite, modeled on `run-cert-standards-076.mjs` and the 067 storage stub): applies 001–077 with and without the storage stub; checks tables, constraints, policies, triggers, grants; `connector_gate` restrictive count rises by exactly 3.
   - D8: as `authenticated` member, `DELETE` on each new table raises `42501` and the row remains; inside a restore fence it succeeds; as `service_role` it succeeds; `authenticated` and `anon` lack `TRUNCATE`.
   - `grazing_seasons`: member INSERT/UPDATE affects 0 rows or is refused; owner/admin succeeds.
   - Attachments: subject in another operation refused (`23503`); changing `storage_path` refused (`42501`); changing `label` / `archived_at` succeeds.
   - Storage stub: member of the operation can SELECT/INSERT an object at a valid path; non-member, bot, bad path refused; UPDATE and DELETE of a bucket object as `authenticated` affect 0 rows.
4. **Connector drift:** `tests/unit/connector/entity-fields.test.js` passes with zero diff to `entity-fields.js` and `table-catalog.js`; `TOOL_VERSION` is `'16'`.

### 7.2 Playwright evidence (`390×844` and `1280×800`, light and dark)
Save PNGs + `measurements.json` (`consoleErrors: []`, `pageErrors: []`, `maxHorizontalOverflowPx: 0`) in `/workspace/gtho-evidence/cert-standards-pr2b/`, with the 77 gate enabled in the test harness:
1. Settings — Declared grazing seasons (owner with overlap warning; member read-only).
2. Feed — Supplement & mineral log list and sheet.
3. Attachments section on batch detail and Edit Animal, including an upload in progress, an uploaded row, an archived row with `▣ Archived`, and a validation error.
4. Treatment history Attachments disclosure; operation documents card.
5. Reports Hub — Season declared grazing seasons, Feed supplement log, Stored feed inventory with Attachments.
Use `@example.com` only if an email appears.

### 7.3 Writer and box gates
- Writer: `--check`, `lint`, `build`, `gen-calc-index --check`, both onboarding bundle checks, `test:hooks`, secret/email scan.
- Box full suite: `/workspace/gtho-test/run-pr.sh` in `TZ=UTC` and `TZ=America/New_York`, both PASS.
- Design PASS is the merge gate for PR 2B. No prod apply, prod data write, storage change, or edge redeploy happens on PR 2B merge.

---

## 8. Post-merge Schema-77 Release Checklist (separate steps after PR 2B merges)

1. **Verified pre-077 prod backup**, including the storage backup step for bucket objects; restore/parity verification (tables, rows, 0 diffs, SHA256SUMS). Record the backup id.
2. **Tim approval card** (via Orchestrator) to apply `077_certification_seasons_supplements_attachments.sql` (cite sha256, backup id, PR 2B merge SHA) and to redeploy both edge functions once the release PR merges.
3. **Prod apply and verification:** ledger row; three tables with columns and CHECKs; RLS policies incl. `connector_gate` (+3) and look-only trio; subject/refs/updated_at triggers; three `*_certification_retention_guard` triggers; `TRUNCATE` revoked from `anon`/`authenticated`; bucket `certification-attachments` private, 10 MiB, six MIME types; exactly two storage policies for the bucket (SELECT, INSERT) and none for UPDATE/DELETE; all operations at `schema_version = 77`.
4. **Schema-77 release PR** (`chore(schema): release schema version 77`): `RELEASED_SCHEMA_VERSION = 77`, `HELD_SCHEMA_VERSIONS = []`; keep `STAGED_TABLES[77]` and `STAGED_COLUMNS[77]` as proofs; `scripts/demo-clone.mjs` `TARGET_SCHEMA_VERSION = 77` and `certification_attachments` emptied; ceiling tests updated (`entity-fields.test.js` expects released 77); user-facing `src/data/release-notes.js` highlight for declared grazing seasons, supplement log, and private attachments, noting files are archived, not deleted. No connector catalog change (D4). Run `node scripts/check-release-ceiling.mjs --function gtho-mcp --stamp 77` and `--function gtho-onboarding --stamp 77`.
5. **Joint edge redeploy (mandatory schema-release rule):** after the release PR merges, redeploy **both** `gtho-mcp` (`--no-verify-jwt`) and `gtho-onboarding` (`verify_jwt: true`), plus any other function matched by `git grep RELEASED_SCHEMA_VERSION`, so Farm Assistant never hits `schema_ahead`. Verify versions incremented, both ACTIVE, and read-only smoke checks (Farm Assistant read/preview and a guided-setup action) succeed with no `schema_ahead`. Record rollback versions from the deploy before redeploy.
6. PR 2C (threshold callouts, D6) is briefed separately after schema 77 is released.

---

## 9. Design rulings that fill plan gaps (no Tim decision needed)

| Topic | Ruling | Basis |
|---|---|---|
| Bucket name / path | `certification-attachments`, `<operation_id>/<attachment_id>/<file_name>` | This brief's task; supersedes plan's `certification-documents`. |
| Storage UPDATE policy | None (immutable objects) | 067 precedent + D8 no silent loss. |
| Grazing season writes | Owner/admin only, in RLS and UI | D2 and plan §3 "owner/admin edits". |
| Supplement units | `kg`, `lb`, `g`, `oz` plus existing feed units `bale`, `sq bale`, `ton`, `bag` | Plan left `unit` free text; closed list keeps reports consistent. |
| File types / size | PDF, JPEG, PNG, WebP, HEIC, HEIF; 10 MiB | Phone photos and certificate PDFs. |
| Attachment subjects | All six plan subject types, including supplement logs and grazing seasons | Plan §8.3. |
| Demo clone attachments | Emptied at release (bytes not cloned) | Clone never copies storage objects. |
