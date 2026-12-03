-- WRITTEN ONLY / NOT APPLIED. Applying needs a verified backup plus Tim's
-- yes at apply time (I.7; later gate: Design PASS + one verified backup, no card).
-- Never run this from a build session; prod v2 is SELECT-only for GTHO Build.
-- Held release (056 pattern): HELD_SCHEMA_VERSIONS = [57], the compiled ceiling stays 56.
-- Rollback SQL is tests/sql/057-insert-rls-rollback.sql (I.7.6); it is not a migration file
-- and does not recreate the dropped _bak table.
-- Migration 057: member-scoped INSERT RLS, anon write revoke, claim-RPC hardening,
-- and DROP of leftover _bak_t1171_alfalfa_20261122 (#388 / OI-0233).
-- Locked scope: session_briefs/SYNC_SERVER_GUARDS_2026-11-18.md Part I.7
-- (Pa1, Ex1, Gr1, Cr1, Dr1) and #388 comments 1845, 2440, 2654.
-- Policy names read from the checked-in migrations (last INSERT policy per table is
-- {table}_insert). operation_members is untouched (056). No bot-specific guards (060).
BEGIN;

-- Dr1: first statement. Safe to run when the table is absent (I.5.11).
DROP TABLE IF EXISTS public._bak_t1171_alfalfa_20261122;

-- Pa1: 47 operation-scoped tables. INSERT only; SELECT/UPDATE/DELETE are not rewritten.
DROP POLICY IF EXISTS ai_bulls_insert ON public.ai_bulls;
CREATE POLICY ai_bulls_insert ON public.ai_bulls
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS amendment_locations_insert ON public.amendment_locations;
CREATE POLICY amendment_locations_insert ON public.amendment_locations
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS amendments_insert ON public.amendments;
CREATE POLICY amendments_insert ON public.amendments
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS animal_bcs_scores_insert ON public.animal_bcs_scores;
CREATE POLICY animal_bcs_scores_insert ON public.animal_bcs_scores
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS animal_breeding_records_insert ON public.animal_breeding_records;
CREATE POLICY animal_breeding_records_insert ON public.animal_breeding_records
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS animal_calving_records_insert ON public.animal_calving_records;
CREATE POLICY animal_calving_records_insert ON public.animal_calving_records
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS animal_classes_insert ON public.animal_classes;
CREATE POLICY animal_classes_insert ON public.animal_classes
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS animal_group_memberships_insert ON public.animal_group_memberships;
CREATE POLICY animal_group_memberships_insert ON public.animal_group_memberships
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS animal_heat_records_insert ON public.animal_heat_records;
CREATE POLICY animal_heat_records_insert ON public.animal_heat_records
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS animal_notes_insert ON public.animal_notes;
CREATE POLICY animal_notes_insert ON public.animal_notes
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS animal_treatments_insert ON public.animal_treatments;
CREATE POLICY animal_treatments_insert ON public.animal_treatments
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS animal_weight_records_insert ON public.animal_weight_records;
CREATE POLICY animal_weight_records_insert ON public.animal_weight_records
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS animals_insert ON public.animals;
CREATE POLICY animals_insert ON public.animals
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS batch_adjustments_insert ON public.batch_adjustments;
CREATE POLICY batch_adjustments_insert ON public.batch_adjustments
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS batch_location_balances_insert ON public.batch_location_balances;
CREATE POLICY batch_location_balances_insert ON public.batch_location_balances
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS batch_moves_insert ON public.batch_moves;
CREATE POLICY batch_moves_insert ON public.batch_moves
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS batch_nutritional_profiles_insert ON public.batch_nutritional_profiles;
CREATE POLICY batch_nutritional_profiles_insert ON public.batch_nutritional_profiles
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS batches_insert ON public.batches;
CREATE POLICY batches_insert ON public.batches
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS event_feed_check_items_insert ON public.event_feed_check_items;
CREATE POLICY event_feed_check_items_insert ON public.event_feed_check_items
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS event_feed_checks_insert ON public.event_feed_checks;
CREATE POLICY event_feed_checks_insert ON public.event_feed_checks
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS event_feed_entries_insert ON public.event_feed_entries;
CREATE POLICY event_feed_entries_insert ON public.event_feed_entries
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS event_group_windows_insert ON public.event_group_windows;
CREATE POLICY event_group_windows_insert ON public.event_group_windows
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS event_paddock_windows_insert ON public.event_paddock_windows;
CREATE POLICY event_paddock_windows_insert ON public.event_paddock_windows
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS events_insert ON public.events;
CREATE POLICY events_insert ON public.events
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS farm_settings_insert ON public.farm_settings;
CREATE POLICY farm_settings_insert ON public.farm_settings
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS farms_insert ON public.farms;
CREATE POLICY farms_insert ON public.farms
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS feed_types_insert ON public.feed_types;
CREATE POLICY feed_types_insert ON public.feed_types
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS forage_types_insert ON public.forage_types;
CREATE POLICY forage_types_insert ON public.forage_types
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS groups_insert ON public.groups;
CREATE POLICY groups_insert ON public.groups
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS harvest_event_fields_insert ON public.harvest_event_fields;
CREATE POLICY harvest_event_fields_insert ON public.harvest_event_fields
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS harvest_events_insert ON public.harvest_events;
CREATE POLICY harvest_events_insert ON public.harvest_events
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS input_product_categories_insert ON public.input_product_categories;
CREATE POLICY input_product_categories_insert ON public.input_product_categories
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS input_products_insert ON public.input_products;
CREATE POLICY input_products_insert ON public.input_products
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS locations_insert ON public.locations;
CREATE POLICY locations_insert ON public.locations
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS manure_batch_transactions_insert ON public.manure_batch_transactions;
CREATE POLICY manure_batch_transactions_insert ON public.manure_batch_transactions
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS manure_batches_insert ON public.manure_batches;
CREATE POLICY manure_batches_insert ON public.manure_batches
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS npk_price_history_insert ON public.npk_price_history;
CREATE POLICY npk_price_history_insert ON public.npk_price_history
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS paddock_observations_insert ON public.paddock_observations;
CREATE POLICY paddock_observations_insert ON public.paddock_observations
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS soil_tests_insert ON public.soil_tests;
CREATE POLICY soil_tests_insert ON public.soil_tests
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS spreaders_insert ON public.spreaders;
CREATE POLICY spreaders_insert ON public.spreaders
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS submissions_insert ON public.submissions;
CREATE POLICY submissions_insert ON public.submissions
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS survey_draft_entries_insert ON public.survey_draft_entries;
CREATE POLICY survey_draft_entries_insert ON public.survey_draft_entries
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS surveys_insert ON public.surveys;
CREATE POLICY surveys_insert ON public.surveys
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS todo_assignments_insert ON public.todo_assignments;
CREATE POLICY todo_assignments_insert ON public.todo_assignments
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS todos_insert ON public.todos;
CREATE POLICY todos_insert ON public.todos
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS treatment_categories_insert ON public.treatment_categories;
CREATE POLICY treatment_categories_insert ON public.treatment_categories
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

DROP POLICY IF EXISTS treatment_types_insert ON public.treatment_types;
CREATE POLICY treatment_types_insert ON public.treatment_types
  FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_member(operation_id));

-- Ex1: operations stays the recorded exception, but the policy role is authenticated
-- (V2: the only remaining WITH CHECK (true) INSERT policy, roles {authenticated}).
DROP POLICY IF EXISTS operations_insert ON public.operations;
CREATE POLICY operations_insert ON public.operations
  FOR INSERT TO authenticated
  WITH CHECK (true);

-- Ex1: app_logs — own user_id; operation_id may be NULL, otherwise accepted member.
-- (select auth.uid()) wrapping is for rewritten policies only (comment 1845; Pa1 leaves
-- remaining bare auth.uid() wraps on untouched SELECT/UPDATE/DELETE to a later item).
DROP POLICY IF EXISTS app_logs_insert ON public.app_logs;
CREATE POLICY app_logs_insert ON public.app_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (operation_id IS NULL OR public.is_operation_member(operation_id))
  );

-- Ex1: user_preferences keeps own user_id; INSERT policy role public → authenticated.
DROP POLICY IF EXISTS user_preferences_insert ON public.user_preferences;
CREATE POLICY user_preferences_insert ON public.user_preferences
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

-- Gr1: revoke anon writes (and TRUNCATE/TRIGGER/REFERENCES) on every public table.
-- anon keeps SELECT. authenticated is unchanged.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM anon;

-- Gr1: ALTER DEFAULT PRIVILEGES once per grantor in pg_default_acl for schema public
-- that currently grants anon any of the revoked privileges. Prod is not queried from
-- this file-only PR; the loop applies whatever grantors exist at apply time (V6).
-- Only grantors current_user is a member of are changed (postgres cannot alter
-- supabase_admin's defaults; #388 comment 2694). Residual grantors are NOTICE'd.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT defaclrole::regrole AS grantor
    FROM pg_default_acl
    WHERE defaclnamespace = 'public'::regnamespace
      AND defaclobjtype = 'r'
      AND EXISTS (
        SELECT 1
        FROM aclexplode(defaclacl) a
        WHERE a.grantee = 'anon'::regrole
          AND a.privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES')
      )
      AND NOT pg_has_role(current_user, defaclrole, 'MEMBER')
  LOOP
    RAISE NOTICE '057 skipping default-privilege grantor % (current_user is not a member)', r.grantor;
  END LOOP;

  FOR r IN
    SELECT defaclrole::regrole AS grantor
    FROM pg_default_acl
    WHERE defaclnamespace = 'public'::regnamespace
      AND defaclobjtype = 'r'
      AND EXISTS (
        SELECT 1
        FROM aclexplode(defaclacl) a
        WHERE a.grantee = 'anon'::regrole
          AND a.privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES')
      )
      AND pg_has_role(current_user, defaclrole, 'MEMBER')
  LOOP
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %s IN SCHEMA public REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON TABLES FROM anon',
      r.grantor
    );
  END LOOP;
END $$;

-- Cr1: claim RPCs keep their two-argument signatures. Body match and UPDATE stay as in 016.
CREATE OR REPLACE FUNCTION public.claim_invite_by_token(p_token uuid, p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'claim_invite_by_token: not authorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.operation_members
  SET user_id = p_user_id,
      accepted_at = now(),
      invite_token = NULL,
      updated_at = now()
  WHERE invite_token = p_token
    AND user_id IS NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_pending_invite(p_email text, p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'claim_pending_invite: not authorized' USING ERRCODE = '42501';
  END IF;
  IF lower(auth.jwt() ->> 'email') IS DISTINCT FROM lower(p_email) THEN
    RAISE EXCEPTION 'claim_pending_invite: not authorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.operation_members
  SET user_id = p_user_id,
      accepted_at = now(),
      invite_token = NULL,
      updated_at = now()
  WHERE email = p_email
    AND user_id IS NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_invite_by_token(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.claim_pending_invite(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_invite_by_token(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_pending_invite(text, uuid) TO authenticated;

UPDATE public.operations SET schema_version = 57 WHERE schema_version < 57;

COMMIT;
