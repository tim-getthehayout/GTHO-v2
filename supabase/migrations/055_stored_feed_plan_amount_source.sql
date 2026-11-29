-- WRITTEN ONLY / NOT APPLIED. Applying needs a verified backup plus Tim's
-- separate yes (AGENTS.md Migration Execution Rule). Never run this from a
-- build session; prod v2 is SELECT-only for GTHO Build.
-- #516 Rc1 (Tim t1786s7064; ruling https://git.sarnford.com/Homelab/GTHO-v2/issues/516#issuecomment-2082).
-- Slot 055 is the ONE file Design assigned to stored-forage slice 3 as well:
-- #516 wrote it first with amount_source; #377 slice 3 (Le1 + Os1 + Bf1, Tim
-- t1766s6967 / t1767s6975) appends the plan-lock table and batches.include_in_budget
-- below, so the file is applied once.
-- Held release: the compiled client ceiling stays 52 until the apply is
-- verified; a separate release PR then raises it to 55. Until then the app
-- never sends or exports amount_source, never reads or writes plan locks or
-- batches.include_in_budget, and treats every plan line as 'herd' and every
-- batch as budgeted.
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

-- #377 slice 3 Le1 + Os1: stored_feed_plan_locks. One row per lock of a plan.
--   lock_date                  the budget start (the farm's local date at lock)
--   computed_on_hand_kg_dm     FED-8 on-hand DM at lock; NULL when it was hidden
--   opening_on_hand_kg_dm      the confirmed or overridden figure (Os1); the budget starts here
--   budget_price_per_kg_dm     DM-weighted $/kg DM of stocked batches at lock; NULL = unpriced
--   plan_snapshot              full plan at lock (Le1): period_start, period_end, notes,
--                              excluded_batch_ids and every plan row (id, start_date, end_date,
--                              planned_pct, planned_kg_dm_per_day, amount_source)
--   superseded_at              NULL = the current lock
-- A re-lock sets superseded_at on the old row and inserts a new one. The app never deletes a
-- lock; they leave only with their plan (ON DELETE CASCADE) or an operation restore (CP-56).
-- The snapshot and the opening figures never change after insert (trigger below).

CREATE TABLE public.stored_feed_plan_locks (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id            uuid NOT NULL REFERENCES public.operations(id),
  plan_id                 uuid NOT NULL REFERENCES public.stored_feed_plans(id) ON DELETE CASCADE,
  locked_at               timestamptz NOT NULL DEFAULT now(),
  lock_date               date NOT NULL,
  note                    text NOT NULL CONSTRAINT stored_feed_plan_locks_note_ck CHECK (btrim(note) <> ''),
  computed_on_hand_kg_dm  numeric CONSTRAINT stored_feed_plan_locks_computed_ck CHECK (computed_on_hand_kg_dm IS NULL OR (computed_on_hand_kg_dm >= 0 AND computed_on_hand_kg_dm < 'Infinity'::numeric)),
  opening_on_hand_kg_dm   numeric NOT NULL CONSTRAINT stored_feed_plan_locks_opening_ck CHECK (opening_on_hand_kg_dm >= 0 AND opening_on_hand_kg_dm < 'Infinity'::numeric),
  budget_price_per_kg_dm  numeric CONSTRAINT stored_feed_plan_locks_price_ck CHECK (budget_price_per_kg_dm IS NULL OR (budget_price_per_kg_dm >= 0 AND budget_price_per_kg_dm < 'Infinity'::numeric)),
  plan_snapshot           jsonb NOT NULL CONSTRAINT stored_feed_plan_locks_snapshot_ck CHECK (jsonb_typeof(plan_snapshot) = 'object'),
  superseded_at           timestamptz,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_stored_feed_plan_locks_op ON public.stored_feed_plan_locks (operation_id);
CREATE INDEX idx_stored_feed_plan_locks_plan ON public.stored_feed_plan_locks (plan_id, locked_at);
-- At most one current lock per plan.
CREATE UNIQUE INDEX stored_feed_plan_locks_current_uq ON public.stored_feed_plan_locks (plan_id) WHERE superseded_at IS NULL;

-- Parent-operation guard (same rule #388 / 053 folds in for plan rows): a lock's operation_id
-- must equal its plan's. Also makes everything but superseded_at / updated_at write-once.
CREATE FUNCTION public.stored_feed_plan_locks_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.stored_feed_plans p WHERE p.id = NEW.plan_id AND p.operation_id = NEW.operation_id) THEN
    RAISE EXCEPTION 'stored_feed_plan_locks.operation_id must match the plan operation' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.operation_id IS DISTINCT FROM OLD.operation_id
       OR NEW.plan_id IS DISTINCT FROM OLD.plan_id OR NEW.locked_at IS DISTINCT FROM OLD.locked_at
       OR NEW.lock_date IS DISTINCT FROM OLD.lock_date OR NEW.note IS DISTINCT FROM OLD.note
       OR NEW.computed_on_hand_kg_dm IS DISTINCT FROM OLD.computed_on_hand_kg_dm
       OR NEW.opening_on_hand_kg_dm IS DISTINCT FROM OLD.opening_on_hand_kg_dm
       OR NEW.budget_price_per_kg_dm IS DISTINCT FROM OLD.budget_price_per_kg_dm
       OR NEW.plan_snapshot IS DISTINCT FROM OLD.plan_snapshot THEN
      RAISE EXCEPTION 'stored_feed_plan_locks rows are write-once except superseded_at' USING ERRCODE = '23514';
    END IF;
    IF OLD.superseded_at IS NOT NULL AND NEW.superseded_at IS DISTINCT FROM OLD.superseded_at THEN
      RAISE EXCEPTION 'a superseded lock stays superseded' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER stored_feed_plan_locks_guard_trg BEFORE INSERT OR UPDATE ON public.stored_feed_plan_locks
  FOR EACH ROW EXECUTE FUNCTION public.stored_feed_plan_locks_guard();

-- Operation-scoped member RLS (045 / 051 / 052 pattern); the insert and update checks also
-- require the plan to belong to the same operation.
ALTER TABLE public.stored_feed_plan_locks ENABLE ROW LEVEL SECURITY;
CREATE POLICY stored_feed_plan_locks_select ON public.stored_feed_plan_locks FOR SELECT TO authenticated
  USING (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL));
CREATE POLICY stored_feed_plan_locks_insert ON public.stored_feed_plan_locks FOR INSERT TO authenticated
  WITH CHECK (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL)
    AND EXISTS (SELECT 1 FROM public.stored_feed_plans p WHERE p.id = plan_id AND p.operation_id = stored_feed_plan_locks.operation_id));
CREATE POLICY stored_feed_plan_locks_update ON public.stored_feed_plan_locks FOR UPDATE TO authenticated
  USING (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL))
  WITH CHECK (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL)
    AND EXISTS (SELECT 1 FROM public.stored_feed_plans p WHERE p.id = plan_id AND p.operation_id = stored_feed_plan_locks.operation_id));
-- DELETE is allowed for members only so the CP-56 restore can clear an operation before it
-- reloads; the app itself never deletes a lock.
CREATE POLICY stored_feed_plan_locks_delete ON public.stored_feed_plan_locks FOR DELETE TO authenticated
  USING (operation_id IN (SELECT operation_id FROM public.operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL));

-- #377 slice 3 Bf1 (Tim t1767s6975): a batch can be left out of budgeting and forecasting.
-- Existing rows backfill to true through the default; existing batch RLS covers the column.
ALTER TABLE public.batches
  ADD COLUMN include_in_budget boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.batches.include_in_budget IS
  '#377 Bf1: false = left out of the stored-feed budget (on-hand, price, fed, starting hay, receipts) and of eaten when every delivery into a pool came from excluded batches.';

UPDATE public.operations SET schema_version = 55 WHERE schema_version < 55;

COMMIT;
