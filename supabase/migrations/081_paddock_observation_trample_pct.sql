-- Migration 081: optional trample percentage on grazing close-outs (paddock_observations.trample_pct).
-- Brief: session_briefs/TRAMPLE_PERCENT_CLOSEOUT_SCOPE_2026-12-29.md (Tim card t2823s11154, Dec 29 2026, all A).
-- FILE ONLY until Tim's apply card with a verified backup.
-- One nullable numeric column (0..100). No default, no backfill. No policy, grant, index, function, or trigger change:
-- RLS on paddock_observations is row-level, so the new column inherits the existing policies.
-- Held: HELD_SCHEMA_VERSIONS = [81] until the release PR after the verified apply.
BEGIN;
ALTER TABLE public.paddock_observations
  ADD COLUMN IF NOT EXISTS trample_pct numeric NULL;
ALTER TABLE public.paddock_observations
  DROP CONSTRAINT IF EXISTS paddock_observations_trample_pct_check;
ALTER TABLE public.paddock_observations
  ADD CONSTRAINT paddock_observations_trample_pct_check
  CHECK (trample_pct IS NULL OR (trample_pct >= 0 AND trample_pct <= 100));
COMMENT ON COLUMN public.paddock_observations.trample_pct IS
  'Trample % on grazing close-outs (Tim card t2823s11154, Dec 29 2026): optional percent (0-100) of entry standing forage trampled. NULL = not recorded.';
UPDATE public.operations SET schema_version = 81 WHERE schema_version < 81;
COMMIT;
