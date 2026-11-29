-- WRITTEN ONLY / NOT APPLIED. Applying needs a verified backup plus Tim's
-- separate yes (AGENTS.md Migration Execution Rule). Never run this from a
-- build session; prod v2 is SELECT-only for GTHO Build.
-- #516 Rc1 (Tim t1786s7064; ruling https://git.sarnford.com/Homelab/GTHO-v2/issues/516#issuecomment-2082).
-- Slot 055 is the ONE file Design assigned to stored-forage slice 3 as well:
-- #516 writes it first with this column, and slice 3 (plan locks, batches
-- include_in_budgeting) appends to the same file BEFORE it is applied once.
-- Held release: the compiled client ceiling stays 52 until the apply is
-- verified; a separate release PR then raises it to 55. Until then the app
-- never sends or exports amount_source and treats every plan line as 'herd'.
--
-- stored_feed_plan_rows.amount_source: where a line's amount came from.
--   'herd'   = prefilled from the herd's need (FED-18) and replaced by Recast
--   'edited' = typed by a person; kept by Recast unless "Replace my edits too"
-- Existing rows (including legacy planned_pct lines) take the default 'herd'.
-- No backfill write. CP-55/CP-56: the column round-trips with the rows and is
-- 'herd' on restore of older backups (BACKUP_MIGRATIONS[54]).

BEGIN;

ALTER TABLE public.stored_feed_plan_rows
  ADD COLUMN amount_source text NOT NULL DEFAULT 'herd'
  CONSTRAINT stored_feed_plan_rows_amount_source_ck CHECK (amount_source IN ('herd', 'edited'));

COMMENT ON COLUMN public.stored_feed_plan_rows.amount_source IS
  '#516 Rc1: herd = prefilled from herd need (Recast replaces it), edited = typed by the user (Recast keeps it unless asked).';

-- (slice 3 appends: plan month locks, batches.include_in_budgeting, then the stamp below)
UPDATE public.operations SET schema_version = 55 WHERE schema_version < 55;

COMMIT;
