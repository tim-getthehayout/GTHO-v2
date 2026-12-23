/**
 * @file OI-0318 — plain labels for guided-setup upload fields.
 * One source for the mapping card (columns, constants, examples) and the draft
 * table headers. Lookup: table-specific label, shared label, columnLabel
 * (Settings labels and "Stored at"), then the raw field name. Never throws.
 * Every label goes through t(). A key whose text differs only in capitalisation
 * from the locked label is reused as it is.
 */
import { t } from '../../../i18n/i18n.js';
import { columnLabel } from './preview-card.js';

/** Fields whose plain name depends on the table. `type` is a location type only. */
const TABLE_FIELD_KEYS = Object.freeze({
  locations: Object.freeze({
    type: 'onboarding.guided.upload.field.type',
  }),
});

/**
 * Shared upload fields. Existing screen keys are reused when the text fits
 * (capitalisation included). New keys live under onboarding.guided.upload.field.
 * `storage_location` is left to columnLabel so "Stored at" stays that one key.
 */
const SHARED_FIELD_KEYS = Object.freeze({
  tag_num: 'animal.tagNum',
  eid: 'animal.eid',
  name: 'animal.animalName',
  sex: 'animal.sex',
  birth_date: 'animal.birthDateShort',
  class_id: 'animal.class',
  group: 'onboarding.guided.upload.field.group',
  date_joined: 'onboarding.guided.upload.field.dateJoined',
  weaned: 'onboarding.guided.upload.field.weaned',
  weaned_date: 'animal.weanDate',
  confirmed_bred: 'animal.statusConfirmedBred',
  confirmed_bred_date: 'animal.confirmedBredDateLabel',
  active: 'animal.active',
  cull_date: 'onboarding.guided.upload.field.cullDate',
  cull_reason: 'onboarding.guided.upload.field.cullReason',
  cull_notes: 'onboarding.guided.upload.field.cullNotes',
  is_bulk: 'animal.kindComposite',
  bulk_head_count: 'animal.bulkHeadCount',
  notes: 'animal.notes',
  land_use: 'location.landUse.label',
  area_hectares: 'location.area',
  field_code: 'location.fieldCode',
  soil_type: 'location.soilType',
  forage_type_id: 'location.forageType',
  capture_percent: 'location.capturePercent',
  farm_id: 'onboarding.farmLabel',
  centroid_lat: 'onboarding.guided.upload.field.latitude',
  centroid_lng: 'onboarding.guided.upload.field.longitude',
  map_source: 'onboarding.guided.upload.field.mapSource',
  archived: 'unitCatalog.archived',
  archived_at: 'unitCatalog.archived',
  color: 'animal.groupColor',
  is_milking: 'onboarding.guided.upload.field.milkingGroup',
  category: 'feed.category',
  unit: 'feed.unit',
  dm_pct: 'onboarding.guided.upload.field.dryMatter',
  n_pct: 'feed.nPct',
  p_pct: 'feed.pPct',
  k_pct: 'feed.kPct',
  default_weight_kg: 'feed.defaultWeight',
  cutting_number: 'feed.cuttingNumber',
  harvest_active: 'feed.harvestActive',
  feed_type_id: 'feed.batchFeedType',
  batch_number: 'feed.batchNumber',
  source: 'feed.batchSource',
  quantity: 'feed.batchQuantity',
  remaining: 'feed.batchRemaining',
  weight_per_unit_kg: 'feed.batchWeightPerUnit',
  cost_per_unit: 'feed.batchCostPerUnit',
  purchase_date: 'onboarding.guided.upload.field.bought',
  include_in_budget: 'feed.batchIncludeInBudget',
});

/**
 * Plain label for one upload field.
 * @param {string} table
 * @param {string} field
 * @returns {string}
 */
export function uploadFieldLabel(table, field) {
  try {
    const key = TABLE_FIELD_KEYS[table]?.[field] ?? SHARED_FIELD_KEYS[field];
    if (key) return t(key);
    if (typeof field !== 'string') return field == null ? '' : String(field);
    const label = columnLabel(field);
    return label == null ? field : String(label);
  } catch {
    try {
      return field == null ? '' : String(field);
    } catch {
      return '';
    }
  }
}
