# APPENDIX — Migration 066 SQL text (guided-setup lifecycle), for GTHO Build to copy into `supabase/migrations/066_setup_lifecycle.sql`

**Generated:** 2026-12-08 (America/New_York / ET) | **Owner:** GTHO Design | **For:** GTHO Build
**Brief:** [`ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md`](ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md) (**LOCKED**, Tim card **t2090s8349**, 7:41 AM ET, 2026-12-08)
**Status:** **SQL text only. This is not a migration file.** The migration `supabase/migrations/066_setup_lifecycle.sql` copied from this text was **applied to prod 2026-12-08 6:34:31 PM ET** (Tim card t2094s8367; apply record in the lifecycle brief and V2_MIGRATION_PLAN §5.3). Build writes the file under `supabase/migrations/` from this text (Design does not write `supabase/`). **Apply needs Tim's card and a verified backup**, and the apply is a **data write** (the backfill of existing operations to `completed`, Q-L3 A). Number **066** is the next free number on `origin/main` `2f10ceaa` (065 is the last file); Build confirms it is still free when it starts.
**Walked against:** `supabase/migrations/060_bot_connector.sql` (`is_bot()`, `connector_audit_events`, grants on `onboarding_sessions`), `056_operation_members_owner_admin_rls.sql` (`is_operation_member`, `is_operation_owner`), `065_onboarding_pr_d.sql` (the `connector_onboarding_live` restrictive policy block, the audit-action CHECK widening, the stamp), `src/data/backup-migrations.js`, `src/data/backup-import.js`.

## What it adds

1. `operation_setup` — one row per operation: the lifecycle state (`not_started`, `in_progress`, `completed`, `dismissed`).
2. `operation_setup_items` — one row per stored checklist item state (`answered` or `skipped`).
3. `operation_setup_cutover` — one row holding the moment 066 was applied. It lets the function tell a farm created **before** 066 (treated as `completed` when it has no row) from one created **after** it (treated as `not_started`). See brief §7 "Restore rule".
4. A guard trigger on `operation_setup`: only an accepted owner (or the server itself) may change `status`, and only along the allowed transitions.
5. The restrictive `connector_onboarding_live` policy on the three new tables (AGENTS.md migration rule 6d).
6. Three new audit actions: `setup_finished`, `setup_dismissed`, `setup_reopened`.
7. The backfill: every existing operation gets `completed` with `status_reason = 'existing_farm'`.
8. The stamp: `schema_version = 66`.

## Forward SQL

```sql
-- Migration 066: guided-setup lifecycle and persisted checklist (#437 P6f).
-- Brief: session_briefs/ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md (LOCKED, Tim card t2090s8349).
-- FILE ONLY until Tim's apply card. The backfill (step 7) is a data write: verified backup first.
BEGIN;

-- 1. Lifecycle, one row per operation.
CREATE TABLE IF NOT EXISTS public.operation_setup (
  operation_id       uuid PRIMARY KEY REFERENCES public.operations(id) ON DELETE CASCADE,
  status             text NOT NULL DEFAULT 'not_started'
                     CHECK (status IN ('not_started','in_progress','completed','dismissed')),
  status_reason      text CHECK (status_reason IS NULL OR status_reason IN ('existing_farm')),
  status_changed_at  timestamptz NOT NULL DEFAULT now(),
  status_changed_by  uuid,
  completed_at       timestamptz,
  completed_by       uuid,
  dismissed_at       timestamptz,
  dismissed_by       uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  -- Dec 8 Build clarification Q1: a backfill row (status_reason = 'existing_farm') may have
  -- completed_at set and completed_by NULL (no person finished it). IS NOT DISTINCT FROM, not '=',
  -- because a CHECK passes on NULL and status_reason is NULL on every row that is not a backfill.
  CONSTRAINT operation_setup_completed_pair CHECK (
    (completed_at IS NULL AND completed_by IS NULL)
    OR (completed_at IS NOT NULL AND completed_by IS NOT NULL)
    OR (status_reason IS NOT DISTINCT FROM 'existing_farm'
        AND completed_at IS NOT NULL AND completed_by IS NULL)
  ),
  CONSTRAINT operation_setup_dismissed_pair CHECK ((dismissed_at IS NULL) = (dismissed_by IS NULL))
);
COMMENT ON TABLE public.operation_setup IS
  '#437 P6f / 066: guided-setup lifecycle per operation. Not in BACKUP_TABLES and not in the sync registry.';

-- 2. Stored checklist item states. "untouched" is the absence of a row.
CREATE TABLE IF NOT EXISTS public.operation_setup_items (
  operation_id  uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
  item_id       text NOT NULL CHECK (item_id IN (
                  'grazing','feeding','nutrient_prices','season','reporting','breeding','dairy',
                  'locations','groups','animal_classes','animals','feed_types','batches')),
  state         text NOT NULL CHECK (state IN ('answered','skipped')),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    uuid,
  PRIMARY KEY (operation_id, item_id)
);
COMMENT ON TABLE public.operation_setup_items IS
  '#437 P6f / 066: stored checklist item states per operation (answered, skipped). Data-area progress is computed on read, never stored.';

-- 3. Cutover moment (one row).
CREATE TABLE IF NOT EXISTS public.operation_setup_cutover (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  cutover_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.operation_setup_cutover (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- 4. Guard: who may change status, and which transitions are allowed.
CREATE OR REPLACE FUNCTION public.operation_setup_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_server boolean := (SELECT auth.uid()) IS NULL;   -- service_role / table owner: no JWT subject
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT v_server AND NOT public.is_operation_owner(NEW.operation_id) THEN
      RAISE EXCEPTION 'setup-owner-required' USING ERRCODE = '42501';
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
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.operation_setup_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS operation_setup_guard ON public.operation_setup;
CREATE TRIGGER operation_setup_guard
  BEFORE INSERT OR UPDATE ON public.operation_setup
  FOR EACH ROW EXECUTE FUNCTION public.operation_setup_guard();

-- Items: stamp updated_at; only an owner (or the server) writes.
CREATE OR REPLACE FUNCTION public.operation_setup_items_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_server boolean := (SELECT auth.uid()) IS NULL;
  v_op uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.operation_id ELSE NEW.operation_id END;
BEGIN
  IF NOT v_server AND NOT public.is_operation_owner(v_op) THEN
    RAISE EXCEPTION 'setup-owner-required' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.operation_setup_items_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS operation_setup_items_guard ON public.operation_setup_items;
CREATE TRIGGER operation_setup_items_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.operation_setup_items
  FOR EACH ROW EXECUTE FUNCTION public.operation_setup_items_guard();

-- 5. RLS. Read: accepted human members. Write: accepted owners. Bots and anon: nothing.
ALTER TABLE public.operation_setup         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operation_setup_items   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operation_setup_cutover ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.operation_setup         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.operation_setup_items   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.operation_setup_cutover FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.operation_setup       TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.operation_setup_items TO authenticated;
-- operation_setup_cutover: no grant to authenticated; read by the function as service_role only.
-- No DELETE on operation_setup: a lifecycle row is never removed by the app (operations cascade only).

DROP POLICY IF EXISTS operation_setup_select ON public.operation_setup;
CREATE POLICY operation_setup_select ON public.operation_setup FOR SELECT TO authenticated
  USING (public.is_operation_member(operation_id) AND NOT (SELECT public.is_bot()));
DROP POLICY IF EXISTS operation_setup_insert ON public.operation_setup;
CREATE POLICY operation_setup_insert ON public.operation_setup FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()));
DROP POLICY IF EXISTS operation_setup_update ON public.operation_setup;
CREATE POLICY operation_setup_update ON public.operation_setup FOR UPDATE TO authenticated
  USING (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()))
  WITH CHECK (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()));

DROP POLICY IF EXISTS operation_setup_items_select ON public.operation_setup_items;
CREATE POLICY operation_setup_items_select ON public.operation_setup_items FOR SELECT TO authenticated
  USING (public.is_operation_member(operation_id) AND NOT (SELECT public.is_bot()));
DROP POLICY IF EXISTS operation_setup_items_insert ON public.operation_setup_items;
CREATE POLICY operation_setup_items_insert ON public.operation_setup_items FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()));
DROP POLICY IF EXISTS operation_setup_items_update ON public.operation_setup_items;
CREATE POLICY operation_setup_items_update ON public.operation_setup_items FOR UPDATE TO authenticated
  USING (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()))
  WITH CHECK (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()));
DROP POLICY IF EXISTS operation_setup_items_delete ON public.operation_setup_items;
CREATE POLICY operation_setup_items_delete ON public.operation_setup_items FOR DELETE TO authenticated
  USING (public.is_operation_owner(operation_id) AND NOT (SELECT public.is_bot()));

-- Restrictive onboarding-live policy on the three new tables (same text as 065 §4; AGENTS.md rule 6d).
DO $live$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['operation_setup','operation_setup_items','operation_setup_cutover'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS connector_onboarding_live ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY connector_onboarding_live ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING (NOT (SELECT public.is_bot()) OR (SELECT public.connector_session_live())) '
      'WITH CHECK (NOT (SELECT public.is_bot()) OR (SELECT public.connector_session_live()))', t);
  END LOOP;
END
$live$;

-- 6. Audit actions (065 list plus three).
ALTER TABLE public.connector_audit_events
  DROP CONSTRAINT IF EXISTS connector_audit_events_action_check;
ALTER TABLE public.connector_audit_events
  ADD CONSTRAINT connector_audit_events_action_check
  CHECK (action IN (
    'provision','reuse','approve','approve_failed','refused','disconnect','auth_revoked',
    'owner_left','member_removed','onboarding_start','onboarding_end','onboarding_expired',
    'access_changed','assignee_left','onboarding_extended',
    'setup_finished','setup_dismissed','setup_reopened'));

-- 7. Backfill (Q-L3 A): every operation that exists now is completed. DATA WRITE.
INSERT INTO public.operation_setup (operation_id, status, status_reason, completed_at)
SELECT o.id, 'completed', 'existing_farm', now()
FROM public.operations o
ON CONFLICT (operation_id) DO NOTHING;
-- completed_by stays NULL for backfilled rows (no person finished them).
-- Allowed by operation_setup_completed_pair (third branch, step 1). completed_at = now() is kept.

-- 8. Stamp.
UPDATE public.operations SET schema_version = 66 WHERE schema_version < 66;

COMMIT;
```

## Rollback SQL (Build puts it in `tests/sql/066-setup-lifecycle-rollback.sql`)

```sql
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
```

Rollback note: if any `setup_*` audit rows were written before a rollback, the narrowed CHECK fails. Delete or relabel nothing; the rollback is only safe before the lifecycle is used, otherwise leave 066 in place and turn the feature off with `GTHO_ONBOARDING_ENABLED`.

## Pre-check (Build puts it in `tests/sql/066-setup-lifecycle-precheck.sql`)

Read-only SELECTs, run before apply. Like the 065 pre-check, wrap them in `BEGIN TRANSACTION READ ONLY;` … `ROLLBACK;` so nothing can write:
1. `SELECT count(*) FROM public.operations;` — the number of rows the backfill will insert (put it on the apply card).
2. `SELECT max(schema_version) FROM public.operations;` — expect 65.
3. `SELECT to_regclass('public.operation_setup'), to_regclass('public.operation_setup_items'), to_regclass('public.operation_setup_cutover');` — expect three NULLs.
4. `SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'connector_audit_events_action_check';` — expect the 065 list (15 actions).

## Client release pieces Build owes in the same PR (AGENTS.md migration rule 6)

- `BACKUP_MIGRATIONS` entry `65` stamps the envelope `b.schema_version = 66` **and each `operations` row** to 66, like steps 62 to 64 (Build choice (b), accepted Dec 8). No table content changes: the new tables are not in backups.
- The three tables are **not** added to `BACKUP_TABLES` or the sync registry. Add a test that asserts that.
- V2_MIGRATION_PLAN §5.3 and §5.3a rows for 066 (docs, with the PR).

## Notes for review

- `EXECUTE FUNCTION` needs PostgreSQL 14 or later (Supabase runs 15 or later). If the harness rejects it, use `EXECUTE PROCEDURE`, which every version accepts.
- The guard treats a caller with no JWT subject (`auth.uid()` NULL) as the server. PostgREST never runs `authenticated` without a subject, and `anon` has no grants, so this is the service role or the table owner only.
- `operation_setup_items` allows DELETE by an owner: that is how an item goes back to "untouched".
- **Backfill and the CHECK (Dec 8 Build clarification Q1).** The first version of `operation_setup_completed_pair` required `completed_at` and `completed_by` both set or both NULL, while step 7 inserts `completed_at = now()` with `completed_by` NULL, so 066 failed with 23514 on any DB that has farms (Build's harness L10). The CHECK is now relaxed only for `status_reason = 'existing_farm'` rows. No other constraint, trigger or audit insert in this appendix trips on the backfill row: `status_reason` allows `'existing_farm'`; `operation_setup_dismissed_pair` is not touched by the backfill; `operation_setup_guard` allows an INSERT with no JWT subject (the migration runs as the table owner) and checks transitions only on UPDATE; step 7 writes no `connector_audit_events` row.
- **Harness note (L10).** L10 must pass **on a DB that has farms** (at least one `operations` row before 066 runs), and must assert that each backfilled row is `status = 'completed'`, `status_reason = 'existing_farm'`, `completed_at` set and `completed_by` NULL. The runner is in `deploy.yml`, so a failure here also fails Pages.
