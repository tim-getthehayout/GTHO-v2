-- Migration 078: farm_settings per-species default daily gain (ADG) for unweaned
-- calves, lambs, and kids. Bulk unweaned offspring weight update (Tim card t2724s10784,
-- Dec 26, 2026, 7:03 PM ET).
-- Brief: session_briefs/BULK_UNWEANED_ADG_WEIGHTS_2026-12-26.md.
-- FILE ONLY until the apply gate with a verified pre-078 backup.
-- Additive only. Nullable, no DB default, no backfill. No new table (connector_gate
-- policy count unchanged). RLS unchanged (existing member-scoped farm_settings policies).
-- Held: HELD_SCHEMA_VERSIONS includes 78 until the schema-78 release PR.

BEGIN;

ALTER TABLE public.farm_settings
  ADD COLUMN IF NOT EXISTS unweaned_adg_calf_kg_day numeric NULL,
  ADD COLUMN IF NOT EXISTS unweaned_adg_lamb_kg_day numeric NULL,
  ADD COLUMN IF NOT EXISTS unweaned_adg_kid_kg_day  numeric NULL;

ALTER TABLE public.farm_settings
  DROP CONSTRAINT IF EXISTS farm_settings_unweaned_adg_calf_kg_day_check,
  DROP CONSTRAINT IF EXISTS farm_settings_unweaned_adg_lamb_kg_day_check,
  DROP CONSTRAINT IF EXISTS farm_settings_unweaned_adg_kid_kg_day_check;

ALTER TABLE public.farm_settings
  ADD CONSTRAINT farm_settings_unweaned_adg_calf_kg_day_check
    CHECK (unweaned_adg_calf_kg_day IS NULL OR (unweaned_adg_calf_kg_day > 0 AND unweaned_adg_calf_kg_day <= 5)),
  ADD CONSTRAINT farm_settings_unweaned_adg_lamb_kg_day_check
    CHECK (unweaned_adg_lamb_kg_day IS NULL OR (unweaned_adg_lamb_kg_day > 0 AND unweaned_adg_lamb_kg_day <= 5)),
  ADD CONSTRAINT farm_settings_unweaned_adg_kid_kg_day_check
    CHECK (unweaned_adg_kid_kg_day IS NULL OR (unweaned_adg_kid_kg_day > 0 AND unweaned_adg_kid_kg_day <= 5));

COMMENT ON COLUMN public.farm_settings.unweaned_adg_calf_kg_day IS
  'Default daily gain (kg/day) for bulk unweaned calf weight estimates. NULL = not set; the app uses 0.9072 kg/day (2.0 lb/day). Adjustable on each run.';
COMMENT ON COLUMN public.farm_settings.unweaned_adg_lamb_kg_day IS
  'Default daily gain (kg/day) for bulk unweaned lamb weight estimates. NULL = not set; the app uses 0.2268 kg/day (0.5 lb/day). Adjustable on each run.';
COMMENT ON COLUMN public.farm_settings.unweaned_adg_kid_kg_day IS
  'Default daily gain (kg/day) for bulk unweaned kid weight estimates. NULL = not set; the app uses 0.1588 kg/day (0.35 lb/day). Adjustable on each run.';

UPDATE public.operations
SET schema_version = 78
WHERE schema_version < 78;

COMMIT;
