-- I.7.6 down script for migration 057. Not a migration file; never applied by the
-- client or the ledger. Recreates the previous INSERT policies, anon grants,
-- default privileges and the two 016 RPC definitions, and sets the stamp back to 56.
-- The dropped _bak_t1171_alfalfa_20261122 table is not recreated by SQL.
BEGIN;

DROP POLICY IF EXISTS ai_bulls_insert ON public.ai_bulls;
CREATE POLICY ai_bulls_insert ON public.ai_bulls FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS amendment_locations_insert ON public.amendment_locations;
CREATE POLICY amendment_locations_insert ON public.amendment_locations FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS amendments_insert ON public.amendments;
CREATE POLICY amendments_insert ON public.amendments FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS animal_bcs_scores_insert ON public.animal_bcs_scores;
CREATE POLICY animal_bcs_scores_insert ON public.animal_bcs_scores FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS animal_breeding_records_insert ON public.animal_breeding_records;
CREATE POLICY animal_breeding_records_insert ON public.animal_breeding_records FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS animal_calving_records_insert ON public.animal_calving_records;
CREATE POLICY animal_calving_records_insert ON public.animal_calving_records FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS animal_classes_insert ON public.animal_classes;
CREATE POLICY animal_classes_insert ON public.animal_classes FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS animal_group_memberships_insert ON public.animal_group_memberships;
CREATE POLICY animal_group_memberships_insert ON public.animal_group_memberships FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS animal_heat_records_insert ON public.animal_heat_records;
CREATE POLICY animal_heat_records_insert ON public.animal_heat_records FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS animal_notes_insert ON public.animal_notes;
CREATE POLICY animal_notes_insert ON public.animal_notes FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS animal_treatments_insert ON public.animal_treatments;
CREATE POLICY animal_treatments_insert ON public.animal_treatments FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS animal_weight_records_insert ON public.animal_weight_records;
CREATE POLICY animal_weight_records_insert ON public.animal_weight_records FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS animals_insert ON public.animals;
CREATE POLICY animals_insert ON public.animals FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS batch_adjustments_insert ON public.batch_adjustments;
CREATE POLICY batch_adjustments_insert ON public.batch_adjustments FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS batch_location_balances_insert ON public.batch_location_balances;
CREATE POLICY batch_location_balances_insert ON public.batch_location_balances FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS batch_moves_insert ON public.batch_moves;
CREATE POLICY batch_moves_insert ON public.batch_moves FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS batch_nutritional_profiles_insert ON public.batch_nutritional_profiles;
CREATE POLICY batch_nutritional_profiles_insert ON public.batch_nutritional_profiles FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS batches_insert ON public.batches;
CREATE POLICY batches_insert ON public.batches FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS event_feed_check_items_insert ON public.event_feed_check_items;
CREATE POLICY event_feed_check_items_insert ON public.event_feed_check_items FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS event_feed_checks_insert ON public.event_feed_checks;
CREATE POLICY event_feed_checks_insert ON public.event_feed_checks FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS event_feed_entries_insert ON public.event_feed_entries;
CREATE POLICY event_feed_entries_insert ON public.event_feed_entries FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS event_group_windows_insert ON public.event_group_windows;
CREATE POLICY event_group_windows_insert ON public.event_group_windows FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS event_paddock_windows_insert ON public.event_paddock_windows;
CREATE POLICY event_paddock_windows_insert ON public.event_paddock_windows FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS events_insert ON public.events;
CREATE POLICY events_insert ON public.events FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS farm_settings_insert ON public.farm_settings;
CREATE POLICY farm_settings_insert ON public.farm_settings FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS farms_insert ON public.farms;
CREATE POLICY farms_insert ON public.farms FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS feed_types_insert ON public.feed_types;
CREATE POLICY feed_types_insert ON public.feed_types FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS forage_types_insert ON public.forage_types;
CREATE POLICY forage_types_insert ON public.forage_types FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS groups_insert ON public.groups;
CREATE POLICY groups_insert ON public.groups FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS harvest_event_fields_insert ON public.harvest_event_fields;
CREATE POLICY harvest_event_fields_insert ON public.harvest_event_fields FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS harvest_events_insert ON public.harvest_events;
CREATE POLICY harvest_events_insert ON public.harvest_events FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS input_product_categories_insert ON public.input_product_categories;
CREATE POLICY input_product_categories_insert ON public.input_product_categories FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS input_products_insert ON public.input_products;
CREATE POLICY input_products_insert ON public.input_products FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS locations_insert ON public.locations;
CREATE POLICY locations_insert ON public.locations FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS manure_batch_transactions_insert ON public.manure_batch_transactions;
CREATE POLICY manure_batch_transactions_insert ON public.manure_batch_transactions FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS manure_batches_insert ON public.manure_batches;
CREATE POLICY manure_batches_insert ON public.manure_batches FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS npk_price_history_insert ON public.npk_price_history;
CREATE POLICY npk_price_history_insert ON public.npk_price_history FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS paddock_observations_insert ON public.paddock_observations;
CREATE POLICY paddock_observations_insert ON public.paddock_observations FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS soil_tests_insert ON public.soil_tests;
CREATE POLICY soil_tests_insert ON public.soil_tests FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS spreaders_insert ON public.spreaders;
CREATE POLICY spreaders_insert ON public.spreaders FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS submissions_insert ON public.submissions;
CREATE POLICY submissions_insert ON public.submissions FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS survey_draft_entries_insert ON public.survey_draft_entries;
CREATE POLICY survey_draft_entries_insert ON public.survey_draft_entries FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS surveys_insert ON public.surveys;
CREATE POLICY surveys_insert ON public.surveys FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS todo_assignments_insert ON public.todo_assignments;
CREATE POLICY todo_assignments_insert ON public.todo_assignments FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS todos_insert ON public.todos;
CREATE POLICY todos_insert ON public.todos FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS treatment_categories_insert ON public.treatment_categories;
CREATE POLICY treatment_categories_insert ON public.treatment_categories FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS treatment_types_insert ON public.treatment_types;
CREATE POLICY treatment_types_insert ON public.treatment_types FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS operations_insert ON public.operations;
CREATE POLICY operations_insert ON public.operations FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS app_logs_insert ON public.app_logs;
CREATE POLICY app_logs_insert ON public.app_logs FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS user_preferences_insert ON public.user_preferences;
CREATE POLICY user_preferences_insert ON public.user_preferences FOR INSERT WITH CHECK (user_id = auth.uid());

GRANT INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public TO anon;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT defaclrole::regrole AS grantor
    FROM pg_default_acl
    WHERE defaclnamespace = 'public'::regnamespace
      AND defaclobjtype = 'r'
      AND NOT pg_has_role(current_user, defaclrole, 'MEMBER')
  LOOP
    RAISE NOTICE '057 rollback skipping default-privilege grantor % (current_user is not a member)', r.grantor;
  END LOOP;

  FOR r IN
    SELECT DISTINCT defaclrole::regrole AS grantor
    FROM pg_default_acl
    WHERE defaclnamespace = 'public'::regnamespace
      AND defaclobjtype = 'r'
      AND pg_has_role(current_user, defaclrole, 'MEMBER')
  LOOP
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %s IN SCHEMA public GRANT INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON TABLES TO anon',
      r.grantor
    );
  END LOOP;
END $$;

-- 016 bodies, no search_path, default PUBLIC execute (as originally created).
CREATE OR REPLACE FUNCTION public.claim_invite_by_token(p_token uuid, p_user_id uuid)
RETURNS void AS $$
BEGIN
  UPDATE operation_members
  SET user_id = p_user_id,
      accepted_at = now(),
      invite_token = NULL,
      updated_at = now()
  WHERE invite_token = p_token
    AND user_id IS NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.claim_pending_invite(p_email text, p_user_id uuid)
RETURNS void AS $$
BEGIN
  UPDATE operation_members
  SET user_id = p_user_id,
      accepted_at = now(),
      invite_token = NULL,
      updated_at = now()
  WHERE email = p_email
    AND user_id IS NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION public.claim_invite_by_token(uuid, uuid) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_pending_invite(text, uuid) TO PUBLIC, anon, authenticated;

UPDATE public.operations SET schema_version = 56;

COMMIT;
