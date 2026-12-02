-- WRITTEN ONLY / NOT APPLIED. Applying needs a verified backup plus Tim's
-- yes at apply time (AGENTS.md Migration Execution Rule; brief §5–§7). Never
-- run this from a build session; prod v2 is SELECT-only for GTHO Build.
-- Held release (056 pattern): HELD_SCHEMA_VERSIONS includes 59, the compiled
-- ceiling stays at RELEASED_SCHEMA_VERSION (56) until a later release PR.
-- 058 is reserved for #437 and stays an empty slot; this file stamps 57 → 59.
-- Rollback SQL is in session_briefs/INDEXES_487_2026-12-02.md section 7 (and
-- the test copy tests/sql/059-additive-indexes-rollback.sql); it is not a
-- migration file.
-- Migration 059: additive indexes on operation_id and foreign-key columns
-- (#487). Locked scope: session_briefs/INDEXES_487_2026-12-02.md Ix1–Ix9
-- (plain single-column b-trees, CREATE INDEX IF NOT EXISTS, no CONCURRENTLY,
-- app_logs and _bak_* excluded). 127 indexes, no column, table, policy or
-- grant change.
BEGIN;

CREATE INDEX IF NOT EXISTS idx_ai_bulls_operation_id ON public.ai_bulls (operation_id);
CREATE INDEX IF NOT EXISTS idx_amendment_locations_amendment_id ON public.amendment_locations (amendment_id);
CREATE INDEX IF NOT EXISTS idx_amendment_locations_location_id ON public.amendment_locations (location_id);
CREATE INDEX IF NOT EXISTS idx_amendment_locations_operation_id ON public.amendment_locations (operation_id);
CREATE INDEX IF NOT EXISTS idx_amendments_input_product_id ON public.amendments (input_product_id);
CREATE INDEX IF NOT EXISTS idx_amendments_manure_batch_id ON public.amendments (manure_batch_id);
CREATE INDEX IF NOT EXISTS idx_amendments_operation_id ON public.amendments (operation_id);
CREATE INDEX IF NOT EXISTS idx_amendments_qty_unit_id ON public.amendments (qty_unit_id);
CREATE INDEX IF NOT EXISTS idx_amendments_spreader_id ON public.amendments (spreader_id);
CREATE INDEX IF NOT EXISTS idx_animal_bcs_scores_animal_id ON public.animal_bcs_scores (animal_id);
CREATE INDEX IF NOT EXISTS idx_animal_bcs_scores_operation_id ON public.animal_bcs_scores (operation_id);
CREATE INDEX IF NOT EXISTS idx_animal_breeding_records_animal_id ON public.animal_breeding_records (animal_id);
CREATE INDEX IF NOT EXISTS idx_animal_breeding_records_operation_id ON public.animal_breeding_records (operation_id);
CREATE INDEX IF NOT EXISTS idx_animal_breeding_records_sire_ai_bull_id ON public.animal_breeding_records (sire_ai_bull_id);
CREATE INDEX IF NOT EXISTS idx_animal_breeding_records_sire_animal_id ON public.animal_breeding_records (sire_animal_id);
CREATE INDEX IF NOT EXISTS idx_animal_calving_records_calf_id ON public.animal_calving_records (calf_id);
CREATE INDEX IF NOT EXISTS idx_animal_calving_records_dam_id ON public.animal_calving_records (dam_id);
CREATE INDEX IF NOT EXISTS idx_animal_calving_records_operation_id ON public.animal_calving_records (operation_id);
CREATE INDEX IF NOT EXISTS idx_animal_calving_records_sire_ai_bull_id ON public.animal_calving_records (sire_ai_bull_id);
CREATE INDEX IF NOT EXISTS idx_animal_calving_records_sire_animal_id ON public.animal_calving_records (sire_animal_id);
CREATE INDEX IF NOT EXISTS idx_animal_classes_operation_id ON public.animal_classes (operation_id);
CREATE INDEX IF NOT EXISTS idx_animal_group_memberships_animal_id ON public.animal_group_memberships (animal_id);
CREATE INDEX IF NOT EXISTS idx_animal_group_memberships_group_id ON public.animal_group_memberships (group_id);
CREATE INDEX IF NOT EXISTS idx_animal_group_memberships_operation_id ON public.animal_group_memberships (operation_id);
CREATE INDEX IF NOT EXISTS idx_animal_heat_records_animal_id ON public.animal_heat_records (animal_id);
CREATE INDEX IF NOT EXISTS idx_animal_heat_records_operation_id ON public.animal_heat_records (operation_id);
CREATE INDEX IF NOT EXISTS idx_animal_notes_animal_id ON public.animal_notes (animal_id);
CREATE INDEX IF NOT EXISTS idx_animal_notes_operation_id ON public.animal_notes (operation_id);
CREATE INDEX IF NOT EXISTS idx_animal_treatments_animal_id ON public.animal_treatments (animal_id);
CREATE INDEX IF NOT EXISTS idx_animal_treatments_dose_unit_id ON public.animal_treatments (dose_unit_id);
CREATE INDEX IF NOT EXISTS idx_animal_treatments_operation_id ON public.animal_treatments (operation_id);
CREATE INDEX IF NOT EXISTS idx_animal_treatments_treatment_type_id ON public.animal_treatments (treatment_type_id);
CREATE INDEX IF NOT EXISTS idx_animal_weight_records_animal_id ON public.animal_weight_records (animal_id);
CREATE INDEX IF NOT EXISTS idx_animal_weight_records_operation_id ON public.animal_weight_records (operation_id);
CREATE INDEX IF NOT EXISTS idx_animals_class_id ON public.animals (class_id);
CREATE INDEX IF NOT EXISTS idx_animals_dam_id ON public.animals (dam_id);
CREATE INDEX IF NOT EXISTS idx_animals_operation_id ON public.animals (operation_id);
CREATE INDEX IF NOT EXISTS idx_animals_sire_ai_bull_id ON public.animals (sire_ai_bull_id);
CREATE INDEX IF NOT EXISTS idx_animals_sire_animal_id ON public.animals (sire_animal_id);
CREATE INDEX IF NOT EXISTS idx_assistant_review_confirmations_actor_id ON public.assistant_review_confirmations (actor_id);
CREATE INDEX IF NOT EXISTS idx_assistant_testing_consents_actor_id ON public.assistant_testing_consents (actor_id);
CREATE INDEX IF NOT EXISTS idx_batch_adjustments_adjusted_by ON public.batch_adjustments (adjusted_by);
CREATE INDEX IF NOT EXISTS idx_batch_adjustments_batch_id ON public.batch_adjustments (batch_id);
CREATE INDEX IF NOT EXISTS idx_batch_adjustments_operation_id ON public.batch_adjustments (operation_id);
CREATE INDEX IF NOT EXISTS idx_batch_location_balances_operation_id ON public.batch_location_balances (operation_id);
CREATE INDEX IF NOT EXISTS idx_batch_moves_from_location_id ON public.batch_moves (from_location_id);
CREATE INDEX IF NOT EXISTS idx_batch_moves_operation_id ON public.batch_moves (operation_id);
CREATE INDEX IF NOT EXISTS idx_batch_moves_to_location_id ON public.batch_moves (to_location_id);
CREATE INDEX IF NOT EXISTS idx_batch_nutritional_profiles_batch_id ON public.batch_nutritional_profiles (batch_id);
CREATE INDEX IF NOT EXISTS idx_batch_nutritional_profiles_operation_id ON public.batch_nutritional_profiles (operation_id);
CREATE INDEX IF NOT EXISTS idx_batches_feed_type_id ON public.batches (feed_type_id);
CREATE INDEX IF NOT EXISTS idx_batches_operation_id ON public.batches (operation_id);
CREATE INDEX IF NOT EXISTS idx_dose_units_operation_id ON public.dose_units (operation_id);
CREATE INDEX IF NOT EXISTS idx_event_feed_check_items_batch_id ON public.event_feed_check_items (batch_id);
CREATE INDEX IF NOT EXISTS idx_event_feed_check_items_feed_check_id ON public.event_feed_check_items (feed_check_id);
CREATE INDEX IF NOT EXISTS idx_event_feed_check_items_feed_type_id ON public.event_feed_check_items (feed_type_id);
CREATE INDEX IF NOT EXISTS idx_event_feed_check_items_location_id ON public.event_feed_check_items (location_id);
CREATE INDEX IF NOT EXISTS idx_event_feed_check_items_operation_id ON public.event_feed_check_items (operation_id);
CREATE INDEX IF NOT EXISTS idx_event_feed_checks_event_id ON public.event_feed_checks (event_id);
CREATE INDEX IF NOT EXISTS idx_event_feed_checks_operation_id ON public.event_feed_checks (operation_id);
CREATE INDEX IF NOT EXISTS idx_event_feed_entries_batch_id ON public.event_feed_entries (batch_id);
CREATE INDEX IF NOT EXISTS idx_event_feed_entries_destination_event_id ON public.event_feed_entries (destination_event_id);
CREATE INDEX IF NOT EXISTS idx_event_feed_entries_event_id ON public.event_feed_entries (event_id);
CREATE INDEX IF NOT EXISTS idx_event_feed_entries_feed_type_id ON public.event_feed_entries (feed_type_id);
CREATE INDEX IF NOT EXISTS idx_event_feed_entries_location_id ON public.event_feed_entries (location_id);
CREATE INDEX IF NOT EXISTS idx_event_feed_entries_operation_id ON public.event_feed_entries (operation_id);
CREATE INDEX IF NOT EXISTS idx_event_feed_entries_return_batch_id ON public.event_feed_entries (return_batch_id);
CREATE INDEX IF NOT EXISTS idx_event_feed_entries_return_storage_location_id ON public.event_feed_entries (return_storage_location_id);
CREATE INDEX IF NOT EXISTS idx_event_feed_entries_source_event_id ON public.event_feed_entries (source_event_id);
CREATE INDEX IF NOT EXISTS idx_event_group_windows_event_id ON public.event_group_windows (event_id);
CREATE INDEX IF NOT EXISTS idx_event_group_windows_group_id ON public.event_group_windows (group_id);
CREATE INDEX IF NOT EXISTS idx_event_group_windows_operation_id ON public.event_group_windows (operation_id);
CREATE INDEX IF NOT EXISTS idx_event_paddock_windows_location_id ON public.event_paddock_windows (location_id);
CREATE INDEX IF NOT EXISTS idx_event_paddock_windows_operation_id ON public.event_paddock_windows (operation_id);
CREATE INDEX IF NOT EXISTS idx_events_farm_id ON public.events (farm_id);
CREATE INDEX IF NOT EXISTS idx_events_operation_id ON public.events (operation_id);
CREATE INDEX IF NOT EXISTS idx_events_source_event_id ON public.events (source_event_id);
CREATE INDEX IF NOT EXISTS idx_farm_settings_operation_id ON public.farm_settings (operation_id);
CREATE INDEX IF NOT EXISTS idx_farms_operation_id ON public.farms (operation_id);
CREATE INDEX IF NOT EXISTS idx_feed_types_forage_type_id ON public.feed_types (forage_type_id);
CREATE INDEX IF NOT EXISTS idx_feed_types_operation_id ON public.feed_types (operation_id);
CREATE INDEX IF NOT EXISTS idx_forage_types_operation_id ON public.forage_types (operation_id);
CREATE INDEX IF NOT EXISTS idx_groups_operation_id ON public.groups (operation_id);
CREATE INDEX IF NOT EXISTS idx_harvest_event_fields_batch_id ON public.harvest_event_fields (batch_id);
CREATE INDEX IF NOT EXISTS idx_harvest_event_fields_feed_type_id ON public.harvest_event_fields (feed_type_id);
CREATE INDEX IF NOT EXISTS idx_harvest_event_fields_harvest_event_id ON public.harvest_event_fields (harvest_event_id);
CREATE INDEX IF NOT EXISTS idx_harvest_event_fields_location_id ON public.harvest_event_fields (location_id);
CREATE INDEX IF NOT EXISTS idx_harvest_event_fields_operation_id ON public.harvest_event_fields (operation_id);
CREATE INDEX IF NOT EXISTS idx_harvest_events_operation_id ON public.harvest_events (operation_id);
CREATE INDEX IF NOT EXISTS idx_input_product_categories_operation_id ON public.input_product_categories (operation_id);
CREATE INDEX IF NOT EXISTS idx_input_product_units_operation_id ON public.input_product_units (operation_id);
CREATE INDEX IF NOT EXISTS idx_input_products_category_id ON public.input_products (category_id);
CREATE INDEX IF NOT EXISTS idx_input_products_operation_id ON public.input_products (operation_id);
CREATE INDEX IF NOT EXISTS idx_input_products_unit_id ON public.input_products (unit_id);
CREATE INDEX IF NOT EXISTS idx_locations_farm_id ON public.locations (farm_id);
CREATE INDEX IF NOT EXISTS idx_locations_forage_type_id ON public.locations (forage_type_id);
CREATE INDEX IF NOT EXISTS idx_locations_operation_id ON public.locations (operation_id);
CREATE INDEX IF NOT EXISTS idx_manure_batch_transactions_amendment_id ON public.manure_batch_transactions (amendment_id);
CREATE INDEX IF NOT EXISTS idx_manure_batch_transactions_batch_id ON public.manure_batch_transactions (batch_id);
CREATE INDEX IF NOT EXISTS idx_manure_batch_transactions_operation_id ON public.manure_batch_transactions (operation_id);
CREATE INDEX IF NOT EXISTS idx_manure_batch_transactions_source_event_id ON public.manure_batch_transactions (source_event_id);
CREATE INDEX IF NOT EXISTS idx_manure_batches_operation_id ON public.manure_batches (operation_id);
CREATE INDEX IF NOT EXISTS idx_manure_batches_source_location_id ON public.manure_batches (source_location_id);
CREATE INDEX IF NOT EXISTS idx_npk_price_history_farm_id ON public.npk_price_history (farm_id);
CREATE INDEX IF NOT EXISTS idx_npk_price_history_operation_id ON public.npk_price_history (operation_id);
CREATE INDEX IF NOT EXISTS idx_operation_members_operation_id ON public.operation_members (operation_id);
CREATE INDEX IF NOT EXISTS idx_operation_members_user_id ON public.operation_members (user_id);
CREATE INDEX IF NOT EXISTS idx_paddock_observations_location_id ON public.paddock_observations (location_id);
CREATE INDEX IF NOT EXISTS idx_paddock_observations_operation_id ON public.paddock_observations (operation_id);
CREATE INDEX IF NOT EXISTS idx_soil_tests_location_id ON public.soil_tests (location_id);
CREATE INDEX IF NOT EXISTS idx_soil_tests_operation_id ON public.soil_tests (operation_id);
CREATE INDEX IF NOT EXISTS idx_spreaders_operation_id ON public.spreaders (operation_id);
CREATE INDEX IF NOT EXISTS idx_survey_draft_entries_location_id ON public.survey_draft_entries (location_id);
CREATE INDEX IF NOT EXISTS idx_survey_draft_entries_operation_id ON public.survey_draft_entries (operation_id);
CREATE INDEX IF NOT EXISTS idx_survey_draft_entries_survey_id ON public.survey_draft_entries (survey_id);
CREATE INDEX IF NOT EXISTS idx_surveys_operation_id ON public.surveys (operation_id);
CREATE INDEX IF NOT EXISTS idx_todo_assignments_operation_id ON public.todo_assignments (operation_id);
CREATE INDEX IF NOT EXISTS idx_todo_assignments_user_id ON public.todo_assignments (user_id);
CREATE INDEX IF NOT EXISTS idx_todos_animal_id ON public.todos (animal_id);
CREATE INDEX IF NOT EXISTS idx_todos_created_by ON public.todos (created_by);
CREATE INDEX IF NOT EXISTS idx_todos_location_id ON public.todos (location_id);
CREATE INDEX IF NOT EXISTS idx_todos_operation_id ON public.todos (operation_id);
CREATE INDEX IF NOT EXISTS idx_treatment_categories_operation_id ON public.treatment_categories (operation_id);
CREATE INDEX IF NOT EXISTS idx_treatment_types_category_id ON public.treatment_types (category_id);
CREATE INDEX IF NOT EXISTS idx_treatment_types_operation_id ON public.treatment_types (operation_id);
CREATE INDEX IF NOT EXISTS idx_user_preferences_active_farm_id ON public.user_preferences (active_farm_id);
CREATE INDEX IF NOT EXISTS idx_user_preferences_user_id ON public.user_preferences (user_id);

UPDATE operations SET schema_version = 59;

COMMIT;
