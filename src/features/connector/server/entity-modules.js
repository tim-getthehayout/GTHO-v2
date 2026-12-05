/**
 * @file #437 PR C1 — static entity module map for write previews.
 * Generated from entity-fields.js so gtho-mcp can import create/validate/toSupabaseShape
 * without a glob. Do not add behavior here. Tables and entity file names must match
 * entity-fields.js (the entity-fields test covers that file).
 */
import * as ent_ai_bull from '../../../entities/ai-bull.js';
import * as ent_amendment_location from '../../../entities/amendment-location.js';
import * as ent_amendment from '../../../entities/amendment.js';
import * as ent_animal_bcs_score from '../../../entities/animal-bcs-score.js';
import * as ent_animal_breeding_record from '../../../entities/animal-breeding-record.js';
import * as ent_animal_calving_record from '../../../entities/animal-calving-record.js';
import * as ent_animal_class from '../../../entities/animal-class.js';
import * as ent_animal_group_membership from '../../../entities/animal-group-membership.js';
import * as ent_animal_heat_record from '../../../entities/animal-heat-record.js';
import * as ent_animal_lactation_period from '../../../entities/animal-lactation-period.js';
import * as ent_animal_note from '../../../entities/animal-note.js';
import * as ent_animal_treatment from '../../../entities/animal-treatment.js';
import * as ent_animal_weight_record from '../../../entities/animal-weight-record.js';
import * as ent_animal from '../../../entities/animal.js';
import * as ent_batch_adjustment from '../../../entities/batch-adjustment.js';
import * as ent_batch_location_balance from '../../../entities/batch-location-balance.js';
import * as ent_batch_move from '../../../entities/batch-move.js';
import * as ent_batch_nutritional_profile from '../../../entities/batch-nutritional-profile.js';
import * as ent_batch from '../../../entities/batch.js';
import * as ent_calf_milk_feeding from '../../../entities/calf-milk-feeding.js';
import * as ent_dose_unit from '../../../entities/dose-unit.js';
import * as ent_event_feed_check_item from '../../../entities/event-feed-check-item.js';
import * as ent_event_feed_check from '../../../entities/event-feed-check.js';
import * as ent_event_feed_entry from '../../../entities/event-feed-entry.js';
import * as ent_event_group_window from '../../../entities/event-group-window.js';
import * as ent_event_paddock_window from '../../../entities/event-paddock-window.js';
import * as ent_event from '../../../entities/event.js';
import * as ent_farm_setting from '../../../entities/farm-setting.js';
import * as ent_farm from '../../../entities/farm.js';
import * as ent_feed_type from '../../../entities/feed-type.js';
import * as ent_forage_type from '../../../entities/forage-type.js';
import * as ent_group from '../../../entities/group.js';
import * as ent_harvest_event_field from '../../../entities/harvest-event-field.js';
import * as ent_harvest_event from '../../../entities/harvest-event.js';
import * as ent_historical_animal_basis from '../../../entities/historical-animal-basis.js';
import * as ent_historical_feeding from '../../../entities/historical-feeding.js';
import * as ent_input_product_category from '../../../entities/input-product-category.js';
import * as ent_input_product_unit from '../../../entities/input-product-unit.js';
import * as ent_input_product from '../../../entities/input-product.js';
import * as ent_location from '../../../entities/location.js';
import * as ent_manure_batch_transaction from '../../../entities/manure-batch-transaction.js';
import * as ent_manure_batch from '../../../entities/manure-batch.js';
import * as ent_milk_pickup from '../../../entities/milk-pickup.js';
import * as ent_npk_price_history from '../../../entities/npk-price-history.js';
import * as ent_offline_voice_notes from '../../../entities/offline-voice-notes.js';
import * as ent_operation from '../../../entities/operation.js';
import * as ent_paddock_observation from '../../../entities/paddock-observation.js';
import * as ent_soil_test from '../../../entities/soil-test.js';
import * as ent_spreader from '../../../entities/spreader.js';
import * as ent_stored_feed_plan_lock from '../../../entities/stored-feed-plan-lock.js';
import * as ent_stored_feed_plan_row from '../../../entities/stored-feed-plan-row.js';
import * as ent_stored_feed_plan from '../../../entities/stored-feed-plan.js';
import * as ent_submission_field_states from '../../../entities/submission-field-states.js';
import * as ent_submission_repro_steps from '../../../entities/submission-repro-steps.js';
import * as ent_submission from '../../../entities/submission.js';
import * as ent_survey_draft_entry from '../../../entities/survey-draft-entry.js';
import * as ent_survey from '../../../entities/survey.js';
import * as ent_todo_assignment from '../../../entities/todo-assignment.js';
import * as ent_todo from '../../../entities/todo.js';
import * as ent_treatment_category from '../../../entities/treatment-category.js';
import * as ent_treatment_type from '../../../entities/treatment-type.js';
import * as ent_voice_entry_attempts from '../../../entities/voice-entry-attempts.js';

/** table name → entity module (create, validate, toSupabaseShape, fromSupabaseShape, FIELDS). */
export const ENTITY_MODULES = Object.freeze({
  ai_bulls: ent_ai_bull,
  amendment_locations: ent_amendment_location,
  amendments: ent_amendment,
  animal_bcs_scores: ent_animal_bcs_score,
  animal_breeding_records: ent_animal_breeding_record,
  animal_calving_records: ent_animal_calving_record,
  animal_classes: ent_animal_class,
  animal_group_memberships: ent_animal_group_membership,
  animal_heat_records: ent_animal_heat_record,
  animal_lactation_periods: ent_animal_lactation_period,
  animal_notes: ent_animal_note,
  animal_treatments: ent_animal_treatment,
  animal_weight_records: ent_animal_weight_record,
  animals: ent_animal,
  batch_adjustments: ent_batch_adjustment,
  batch_location_balances: ent_batch_location_balance,
  batch_moves: ent_batch_move,
  batch_nutritional_profiles: ent_batch_nutritional_profile,
  batches: ent_batch,
  calf_milk_feedings: ent_calf_milk_feeding,
  dose_units: ent_dose_unit,
  event_feed_check_items: ent_event_feed_check_item,
  event_feed_checks: ent_event_feed_check,
  event_feed_entries: ent_event_feed_entry,
  event_group_windows: ent_event_group_window,
  event_paddock_windows: ent_event_paddock_window,
  events: ent_event,
  farm_settings: ent_farm_setting,
  farms: ent_farm,
  feed_types: ent_feed_type,
  forage_types: ent_forage_type,
  groups: ent_group,
  harvest_event_fields: ent_harvest_event_field,
  harvest_events: ent_harvest_event,
  historical_animal_basis: ent_historical_animal_basis,
  historical_feedings: ent_historical_feeding,
  input_product_categories: ent_input_product_category,
  input_product_units: ent_input_product_unit,
  input_products: ent_input_product,
  locations: ent_location,
  manure_batch_transactions: ent_manure_batch_transaction,
  manure_batches: ent_manure_batch,
  milk_pickups: ent_milk_pickup,
  npk_price_history: ent_npk_price_history,
  offline_voice_notes: ent_offline_voice_notes,
  operations: ent_operation,
  paddock_observations: ent_paddock_observation,
  soil_tests: ent_soil_test,
  spreaders: ent_spreader,
  stored_feed_plan_locks: ent_stored_feed_plan_lock,
  stored_feed_plan_rows: ent_stored_feed_plan_row,
  stored_feed_plans: ent_stored_feed_plan,
  submission_field_states: ent_submission_field_states,
  submission_repro_steps: ent_submission_repro_steps,
  submissions: ent_submission,
  survey_draft_entries: ent_survey_draft_entry,
  surveys: ent_survey,
  todo_assignments: ent_todo_assignment,
  todos: ent_todo,
  treatment_categories: ent_treatment_category,
  treatment_types: ent_treatment_type,
  voice_entry_attempts: ent_voice_entry_attempts,
});

